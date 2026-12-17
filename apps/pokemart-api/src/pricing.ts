import { randomUUID } from 'node:crypto';
import { hash, rows, reject, type DB } from './commerce.js';
import { member } from './membership.js';

type Line = { kind: 'item' | 'pokemon'; productId: number; quantity: number };
type Kyc = { status: string; level: number } | null;
export type Campaign = {
  name: string;
  mode: 'AUTO' | 'CODE' | 'TIER';
  code?: string;
  startsAt: string;
  endsAt: string;
  kind: 'PERCENT' | 'FIXED';
  value: number;
  minimum: number;
  cap?: number;
  priority: number;
  include: string[];
  exclude: string[];
  tiers?: string[];
  kyc?: number[];
  newDays?: number;
  firstOnly?: boolean;
  quota?: number;
  perUser?: number;
  grants?: number[];
  schedule?: 'MONTHLY' | 'ONCE';
  issueTime?: string;
  validityDays?: number;
  monthEnd?: boolean;
};
const integer = (n: number, min = 1, max = 2147483647) =>
  Number.isSafeInteger(n) && n >= min && n <= max;
export function validate(c: Campaign) {
  const targets = (a: string[]) =>
    Array.isArray(a) &&
    a.every(
      (t) =>
        typeof t === 'string' &&
        /^(all|item|pokemon|(item|pokemon):[1-9]\d*|(type|category):[a-z0-9-]+)$/.test(
          t,
        ),
    );
  const date = (s: string) =>
    typeof s === 'string' &&
    /(Z|[+-]\d\d:\d\d)$/.test(s) &&
    Number.isFinite(Date.parse(s));
  if (
    !c ||
    typeof c.name !== 'string' ||
    !c.name.trim() ||
    c.name.length > 80 ||
    !['AUTO', 'CODE', 'TIER'].includes(c.mode) ||
    (c.mode === 'CODE'
      ? typeof c.code !== 'string' || !/^([A-Z0-9-]{3,32})$/.test(c.code)
      : c.code !== undefined) ||
    (c.mode === 'TIER' &&
      ((c.schedule !== undefined &&
        !['ONCE', 'MONTHLY'].includes(c.schedule)) ||
        (c.issueTime !== undefined &&
          (typeof c.issueTime !== 'string' ||
            !/^([01]\d|2[0-3]):[0-5]\d$/.test(c.issueTime))) ||
        (c.validityDays !== undefined && !integer(c.validityDays, 1, 365)) ||
        (c.monthEnd !== undefined && typeof c.monthEnd !== 'boolean') ||
        !Array.isArray(c.grants) ||
        c.grants.length !== 3 ||
        !c.grants.some(Boolean) ||
        !c.grants.every((v) => integer(v, 0, 20)))) ||
    !date(c.startsAt) ||
    !date(c.endsAt) ||
    Date.parse(c.endsAt) <= Date.parse(c.startsAt) ||
    !['PERCENT', 'FIXED'].includes(c.kind) ||
    !integer(c.value, 1, c.kind === 'PERCENT' ? 10000 : 2147483647) ||
    !integer(c.minimum, 0) ||
    !integer(c.priority, 0) ||
    !targets(c.include) ||
    !c.include.length ||
    !targets(c.exclude) ||
    [c.cap, c.quota, c.perUser].some((x) => x != null && !integer(x)) ||
    (c.firstOnly !== undefined && typeof c.firstOnly !== 'boolean') ||
    (c.newDays != null && !integer(c.newDays, 1, 365)) ||
    (c.tiers !== undefined &&
      (!Array.isArray(c.tiers) ||
        !c.tiers.length ||
        !c.tiers.every((t) => ['BRONZE', 'SILVER', 'GOLD'].includes(t)))) ||
    (c.kyc !== undefined &&
      (!Array.isArray(c.kyc) ||
        !c.kyc.length ||
        !c.kyc.every((t) => integer(t, 0, 2))))
  )
    reject('VALIDATION_ERROR', 400);
}

export function allocate(lines: Line[], weights: number[], amount: number) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map(() => 0);
  const products = weights.map((w) => BigInt(w) * BigInt(amount));
  const shares = products.map((p) => Number(p / BigInt(sum)));
  const ranking = lines
    .map((l, i) => ({ ...l, i, r: Number(products[i] % BigInt(sum)) }))
    .sort(
      (a, b) =>
        b.r - a.r || a.kind.localeCompare(b.kind) || a.productId - b.productId,
    );
  const remainder = amount - shares.reduce((a, b) => a + b, 0);
  for (const { i } of ranking.slice(0, remainder)) shares[i]++;
  return shares;
}
export function coupon(body: Record<string, unknown>) {
  if (body.couponCode === undefined) return '';
  if (
    typeof body.couponCode !== 'string' ||
    !/^[a-z0-9-]{3,40}$/i.test(body.couponCode)
  )
    reject('VALIDATION_ERROR', 400);
  return body.couponCode.toUpperCase();
}
export async function price(
  db: DB,
  user: string,
  lines: Line[],
  kyc: Kyc,
  body: Record<string, unknown>,
  sale?: { kind: string; id: string },
) {
  const code = coupon(body);
  const campaigns = await rows(
    db,
    "SELECT * FROM promotions WHERE state='PUBLISHED' ORDER BY id" +
      (sale ? ' FOR UPDATE' : ''),
  );
  const now = new Date();
  const costs: number[] = [],
    tags: string[][] = [];
  for (const l of lines) {
    const [item] = await rows(
      db,
      `SELECT l.price,l.active,l.stock,l.required_kyc_level,i.category,p.types FROM listings l LEFT JOIN item_reference i ON i.source_id=l.item_source_id LEFT JOIN pokemon_reference p ON p.source_id=l.pokemon_source_id WHERE l.${l.kind}_source_id=?`,
      [l.productId],
    );
    if (!item?.active || item.stock < l.quantity) reject('INSUFFICIENT_STOCK');
    if (kyc?.status === 'PENDING_REVIEW') reject('KYC_PENDING_REVIEW', 403);
    if (
      item.required_kyc_level &&
      (!kyc || kyc.status !== 'ACTIVE' || kyc.level < item.required_kyc_level)
    )
      reject('KYC_LEVEL_REQUIRED', 403);
    costs.push(item.price * l.quantity);
    const types =
      typeof item.types === 'string' ? JSON.parse(item.types) : item.types;
    tags.push([
      'all',
      l.kind,
      l.kind + ':' + l.productId,
      ...(item.category ? ['category:' + item.category] : []),
      ...(types ?? []).map((t: string) => 'type:' + t),
    ]);
  }
  const subtotal = costs.reduce((a, b) => a + b, 0);
  const [grant] = code
    ? await rows(
        db,
        'SELECT * FROM coupon_grants WHERE code=? AND user_id=? AND used_at IS NULL AND (expires_at IS NULL OR expires_at>NOW(3))' +
          (sale ? ' FOR UPDATE' : ''),
        [code, user],
      )
    : [];
  const offers = [];
  for (const row of campaigns) {
    const c: Campaign = row.config;
    if (
      now.getTime() < Date.parse(c.startsAt) ||
      now.getTime() >= Date.parse(c.endsAt)
    )
      continue;
    if (
      (c.mode === 'CODE' && c.code !== code) ||
      (c.mode === 'TIER' && grant?.promotion_id !== row.id)
    )
      continue;
    if (
      c.kyc &&
      (!kyc || kyc.status !== 'ACTIVE' || !c.kyc.includes(kyc.level))
    )
      continue;
    if (
      c.mode !== 'TIER' &&
      c.tiers &&
      !c.tiers.includes((await member(db, user, now)).tier)
    )
      continue;
    if (
      c.firstOnly &&
      (await rows(db, 'SELECT 1 FROM sales WHERE user_id=? LIMIT 1', [user]))
        .length
    )
      continue;
    if (
      c.mode !== 'TIER' &&
      c.newDays &&
      !(
        await rows(
          db,
          'SELECT 1 FROM users WHERE user_id=? AND created_at>NOW(3)-INTERVAL ? DAY',
          [user, c.newDays],
        )
      ).length
    )
      continue;
    const weights = costs.map((v, i) =>
      c.include.some((t) => tags[i].includes(t)) &&
      !c.exclude.some((t) => tags[i].includes(t))
        ? v
        : 0,
    );
    const eligible = weights.reduce((a, b) => a + b, 0);
    if (!eligible || eligible < c.minimum) continue;
    const discount = Math.min(
      eligible,
      c.cap ?? eligible,
      c.kind === 'FIXED' ? c.value : Math.floor((eligible * c.value) / 10000),
    );
    if (!discount) continue;
    const [used] = await rows(
      db,
      'SELECT COUNT(*) n,SUM(user_id=?) personal FROM promotion_uses WHERE promotion_id=?',
      [user, row.id],
    );
    if (
      (c.quota && used.n >= c.quota) ||
      (c.perUser && used.personal >= c.perUser)
    )
      continue;
    offers.push({
      id: String(row.id),
      version: row.version,
      c,
      discount,
      weights,
    });
  }
  offers.sort(
    (a, b) =>
      b.discount - a.discount ||
      b.c.priority - a.c.priority ||
      a.id.localeCompare(b.id),
  );
  const auto = offers.find((o) => o.c.mode === 'AUTO');
  const best = code ? offers.find((o) => o.c.mode !== 'AUTO') : auto;
  if (code && !best) reject('COUPON_UNAVAILABLE');
  if (best && auto && best.discount < auto.discount)
    reject('COUPON_NOT_BETTER');
  const discount = best?.discount ?? 0;
  const shares = allocate(lines, best?.weights ?? costs, discount);
  const summary = {
    subtotal,
    discountTotal: discount,
    netTotal: subtotal - discount,
    promotionId: best?.id ?? null,
    name: best?.c.name ?? null,
  };
  const details = lines.map((l, i) => ({
    key: l.kind + ':' + l.productId,
    quantity: l.quantity,
    totalPrice: costs[i],
    discountAmount: shares[i],
    netAmount: costs[i] - shares[i],
  }));
  const fingerprint = hash([
    summary,
    best?.version,
    code,
    [...details].sort((a, b) => a.key.localeCompare(b.key)),
  ]);
  if (!sale) {
    const quoteId = randomUUID(),
      expiresAt = new Date(
        Math.min(
          now.getTime() + 300000,
          best ? Date.parse(best.c.endsAt) : Infinity,
        ),
      );
    await db.execute(
      'INSERT INTO checkout_quotes(id,user_id,fingerprint,expires_at) VALUES (?,?,?,?)',
      [quoteId, user, fingerprint, expiresAt],
    );
    return { quoteId, expiresAt, summary, lines: details };
  }
  if (body.quoteId !== undefined || best || code) {
    if (typeof body.quoteId !== 'string' || body.quoteId.length !== 36)
      reject('QUOTE_REQUIRED');
    const [quote] = await rows(
      db,
      'SELECT * FROM checkout_quotes WHERE id=? AND user_id=? FOR UPDATE',
      [body.quoteId, user],
    );
    if (
      !quote ||
      quote.used_at ||
      quote.expires_at <= now ||
      quote.fingerprint !== fingerprint
    )
      reject('QUOTE_CHANGED');
    await db.execute('UPDATE checkout_quotes SET used_at=NOW(3) WHERE id=?', [
      body.quoteId,
    ]);
  }
  if (best) {
    await db.execute('INSERT INTO promotion_uses VALUES (?,?,?,?,?)', [
      best.id,
      user,
      sale.kind,
      sale.id,
      JSON.stringify({ summary, details, version: best.version }),
    ]);
    if (grant)
      await db.execute('UPDATE coupon_grants SET used_at=NOW(3) WHERE id=?', [
        grant.id,
      ]);
  }
  return { summary, lines: details };
}
