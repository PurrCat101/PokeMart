import { rows, type DB } from './commerce.js';

const offset = 7 * 3600 * 1000;
export function period(at: Date) {
  const local = new Date(at.getTime() + offset);
  const year = local.getUTCFullYear();
  const month = local.getUTCMonth() < 6 ? 0 : 6;
  const startOf = (m: number) => new Date(Date.UTC(year, m, 1) - offset);
  return {
    year,
    start: startOf(month),
    end: startOf(month + 6),
    previous: startOf(month - 6),
    reset: startOf(12),
    yearStart: startOf(0),
    previousYearStart: startOf(month === 0 ? -12 : 0),
  };
}
export const defaults = [
  { tier: 'BRONZE', spend: 0, orders: 0, points: 0 },
  { tier: 'SILVER', spend: 5000, orders: 5, points: 50 },
  { tier: 'GOLD', spend: 20000, orders: 15, points: 200 },
];
export function qualify(
  spend: number,
  orders: number,
  points: number,
  levels = defaults,
) {
  return levels
    .filter((l) => spend >= l.spend && orders >= l.orders && points >= l.points)
    .at(-1)!.tier;
}
export const localDay = (date: Date) =>
  new Date(date.getTime() + offset).toISOString().slice(0, 10);
export async function policy(db: DB, start: Date): Promise<typeof defaults> {
  const [row] = await rows(
    db,
    'SELECT levels FROM membership_policies WHERE effective_from<=? ORDER BY effective_from DESC LIMIT 1',
    [localDay(start)],
  );
  return row?.levels ?? defaults;
}
async function progress(
  db: DB,
  user: string,
  start: Date,
  end: Date,
  yearStart: Date,
) {
  const [row] = await rows(
    db,
    `SELECT SUM(IF(completed_at>=?,qualifying_total,0)) spend,
    SUM(completed_at>=?) orders,SUM(qualifying_total) annual FROM membership_qualifications
    WHERE user_id=? AND completed_at>=? AND completed_at<?`,
    [start, start, user, yearStart, end],
  );
  return {
    netSpend: Number(row.spend),
    orderCount: Number(row.orders),
    points: Math.floor(Number(row.annual) / 100),
  };
}
export async function member(db: DB, user: string, at: Date, persist = false) {
  const p = period(at);
  const [snapshot] = await rows(
    db,
    'SELECT tier FROM membership_periods WHERE user_id=? AND period_start=?',
    [user, localDay(p.start)],
  );
  let tier: string = snapshot?.tier;
  if (!tier) {
    const prev = await progress(
      db,
      user,
      p.previous,
      p.start,
      p.previousYearStart,
    );
    tier = qualify(
      prev.netSpend,
      prev.orderCount,
      prev.points,
      await policy(db, p.start),
    );
    if (persist)
      await db.execute(
        'INSERT INTO membership_periods VALUES (?,?,?,?,?,?) ON DUPLICATE KEY UPDATE user_id=user_id',
        [
          user,
          localDay(p.start),
          tier,
          prev.netSpend,
          prev.orderCount,
          prev.points,
        ],
      );
  }
  const now = await progress(db, user, p.start, p.end, p.yearStart);
  const levels = await policy(db, p.end);
  return {
    tier,
    periodStart: p.start,
    nextEvaluationAt: p.end,
    resetAt: p.reset,
    pointsBalance: now.points,
    progress: now,
    levels,
    projectedTier: qualify(now.netSpend, now.orderCount, now.points, levels),
  };
}

// The caller holds the wallet and sale locks. One checkout earns once, after the last receipt closes.
export async function complete(db: DB, user: string, kind: string, id: string) {
  const [summary] = await rows(
    db,
    `SELECT COUNT(*) n,COUNT(r.resolved_at) done,MAX(r.resolved_at) closed,SUM(r.eligible_amount) total
    FROM purchases p LEFT JOIN purchase_receipts r ON p.id=r.purchase_id
    WHERE p.user_id=? AND ${kind === 'CHECKOUT' ? 'p.checkout_id' : 'p.id'}=?`,
    [user, id],
  );
  if (!summary.n || summary.done !== summary.n) return;
  const total = Number(summary.total);
  let earned = 0;
  if (total > 0) {
    const { year } = period(summary.closed);
    await db.execute(
      'INSERT INTO loyalty_accounts(user_id,calendar_year,year_net_spend) VALUES (?,?,?) ON DUPLICATE KEY UPDATE year_net_spend=year_net_spend+?',
      [user, year, total, total],
    );
    const [account] = await rows(
      db,
      'SELECT * FROM loyalty_accounts WHERE user_id=? AND calendar_year=?',
      [user, year],
    );
    earned =
      Number(account.points_balance) -
      Math.floor((Number(account.year_net_spend) - total) / 100);
    await db.execute(
      'INSERT INTO membership_qualifications VALUES (?,?,?,?,?,?,?)',
      [kind, id, user, summary.closed, total, earned, account.points_balance],
    );
  }
  await db.execute(
    'UPDATE sales SET completed_at=?,qualifying_total=?,points_earned=? WHERE source_kind=? AND source_id=?',
    [summary.closed, total, earned, kind, id],
  );
}
