import { randomUUID } from 'node:crypto';
import type { Router } from 'express';
import type { Pool } from 'mysql2/promise';
import {
  type DB,
  reject,
  rows,
  transaction,
  command,
  version,
} from './commerce.js';
import { member, localDay } from './membership.js';
import { validate, type Campaign } from './pricing.js';

const active = (config: Campaign) =>
  Date.parse(config.startsAt) <= Date.now() &&
  Date.now() < Date.parse(config.endsAt);
const day = 86400000,
  offset = 7 * 3600000;
export function cutoffs(c: Campaign, now: number) {
  const start = Date.parse(c.startsAt),
    end = Math.min(now + 1, Date.parse(c.endsAt));
  if (c.schedule !== 'MONTHLY') return start < end ? [new Date(start)] : [];
  const [h, m] = (c.issueTime ?? '00:05').split(':').map(Number);
  const first = new Date(start + offset);
  const dates = [];
  for (let month = first.getUTCMonth(); ; month++) {
    const time = Date.UTC(first.getUTCFullYear(), month, 1, h - 7, m);
    if (time >= end) break;
    if (time >= start) dates.push(new Date(time));
  }
  return dates;
}
export function expiry(c: Campaign, at: Date) {
  const d = new Date(at.getTime() + offset);
  return new Date(
    Math.min(
      Date.parse(c.endsAt),
      at.getTime() + (c.validityDays ?? 365) * day,
      c.monthEnd
        ? Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - offset
        : Infinity,
    ),
  );
}
async function recipients(db: DB, c: Campaign, at: Date) {
  const users = await rows(
    db,
    `SELECT user_id FROM users u WHERE is_active=1 AND created_at<=?
 AND (? IS NULL OR created_at>?) AND (?=0 OR NOT EXISTS(SELECT 1 FROM sales WHERE user_id=u.user_id AND purchased_at<?)) ORDER BY user_id`,
    [
      at,
      c.newDays ?? null,
      c.newDays ? new Date(at.getTime() - day * c.newDays) : null,
      Number(!!c.firstOnly),
      at,
    ],
  );
  const result = [];
  for (const { user_id: user } of users) {
    const { tier } = await member(db, user, at);
    if (c.tiers && !c.tiers.includes(tier)) continue;
    const quantity =
      c.grants?.[['BRONZE', 'SILVER', 'GOLD'].indexOf(tier)] ?? 0;
    if (quantity) result.push({ user, quantity, tier });
  }
  return result;
}
async function issue(db: DB, id: string) {
  const [run] = await rows(
    db,
    'SELECT * FROM coupon_runs WHERE id=? FOR UPDATE',
    [id],
  );
  if (!run || run.status !== 'PENDING') return;
  const [plan] = await rows(
    db,
    'SELECT state,config FROM promotions WHERE id=? FOR SHARE',
    [run.promotion_id],
  );
  if (plan?.state !== 'PUBLISHED') return;
  const ends = expiry(plan.config, run.cutoff);
  if (ends.getTime() <= Date.now()) {
    await db.execute(
      "UPDATE coupon_runs SET status='SKIPPED',reason='EXPIRED' WHERE id=?",
      [id],
    );
    return;
  }
  let issued = 0;
  for (const { user, quantity, tier } of await recipients(
    db,
    plan.config,
    run.cutoff,
  )) {
    await db.execute('INSERT INTO coupon_recipients VALUES(?,?,?,?)', [
      id,
      user,
      tier,
      quantity,
    ]);
    for (let slot = 0; slot < quantity; slot++) {
      await db.execute(
        'INSERT INTO coupon_grants(id,promotion_id,user_id,code,period_start,tier,slot,expires_at,run_id) VALUES(?,?,?,?,?,?,?,?,?)',
        [
          randomUUID(),
          run.promotion_id,
          user,
          'MEM-' + randomUUID().replaceAll('-', '').toUpperCase(),
          localDay(run.cutoff),
          tier,
          slot,
          ends,
          id,
        ],
      );
      issued++;
    }
  }
  await db.execute(
    "UPDATE coupon_runs SET status='COMPLETED',attempts=attempts+1,issued=?,reason=NULL WHERE id=?",
    [issued, id],
  );
}
export async function distribute(pool: Pool) {
  const plans = await rows(
    pool,
    "SELECT * FROM promotions WHERE state='PUBLISHED' AND config->>'$.mode'='TIER'",
  );
  for (const plan of plans) {
    for (const cutoff of cutoffs(plan.config, Date.now())) {
      await pool.execute(
        'INSERT IGNORE INTO coupon_runs(id,promotion_id,cutoff) VALUES(?,?,?)',
        [randomUUID(), plan.id, cutoff],
      );
    }
  }
  const pending = await rows(
    pool,
    "SELECT id FROM coupon_runs WHERE status='PENDING' ORDER BY cutoff",
  );
  for (const { id } of pending) {
    try {
      await transaction(pool, (db) => issue(db, id));
    } catch (e) {
      await pool.execute(
        "UPDATE coupon_runs SET status='FAILED',reason='ISSUE_FAILED',attempts=attempts+1 WHERE id=? AND status='PENDING'",
        [id],
      );
      console.error('Coupon issue failed', id, (e as { code: string }).code);
    }
  }
}
export function campaigns(router: Router, pool: Pool) {
  router.get('/me/coupons', async (req, res) => {
    const user = res.locals.actor;
    await distribute(pool);
    const list = await rows(
      pool,
      'SELECT g.code,g.tier,g.used_at usedAt,g.expires_at expiresAt,p.config,p.state FROM coupon_grants g JOIN promotions p ON p.id=g.promotion_id WHERE g.user_id=? ORDER BY period_start DESC',
      [user],
    );
    res.json({
      items: list.map((g) => ({
        code: g.code,
        tier: g.tier,
        name: g.config.name,
        endsAt: g.expiresAt ?? g.config.endsAt,
        state: g.usedAt
          ? 'USED'
          : g.state === 'PUBLISHED' &&
              active(g.config) &&
              (!g.expiresAt || g.expiresAt > new Date())
            ? 'AVAILABLE'
            : 'INACTIVE',
      })),
    });
  });
  // Suggestions for the Include / Exclude pickers: the same targets pricing.ts understands (all, pokemon, item,
  // pokemon:ID, item:ID, category:X, type:X). `q` narrows by name or id; without it only the broad choices come back.
  router.get('/admin/catalog-options', async (req, res) => {
    const q = String(req.query.q ?? '').trim().toLowerCase().slice(0, 40);
    const like = '%' + q.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    const id = /^[1-9]\d{0,8}$/.test(q) ? Number(q) : -1;
    type Option = { value: string; label: string; group: string };
    const shortcuts: Option[] = [
      { value: 'all', label: 'Everything', group: 'Everything' },
      { value: 'pokemon', label: 'All Pokémon', group: 'Everything' },
      { value: 'item', label: 'All items', group: 'Everything' },
    ].filter((o) => !q || (o.value + ' ' + o.label.toLowerCase()).includes(q));
    const categories = await rows(
      pool,
      'SELECT DISTINCT category v FROM item_reference WHERE category IS NOT NULL AND category LIKE ? ORDER BY category LIMIT 20',
      [like],
    );
    const types = await rows(
      pool,
      `SELECT DISTINCT jt.t v FROM pokemon_reference p, JSON_TABLE(p.types, '$[*]' COLUMNS(t VARCHAR(30) PATH '$')) jt
       WHERE jt.t LIKE ? ORDER BY jt.t LIMIT 20`,
      [like],
    );
    const pokemon = q
      ? await rows(
          pool,
          `SELECT p.source_id v,p.name n FROM pokemon_reference p JOIN listings l ON l.pokemon_source_id=p.source_id
           WHERE p.name LIKE ? OR p.source_id=? ORDER BY p.source_id LIMIT 10`,
          [like, id],
        )
      : [];
    const items = q
      ? await rows(
          pool,
          `SELECT i.source_id v,i.name n FROM item_reference i JOIN listings l ON l.item_source_id=i.source_id
           WHERE i.name LIKE ? OR i.source_id=? ORDER BY i.source_id LIMIT 10`,
          [like, id],
        )
      : [];
    res.json({
      items: [
        ...shortcuts,
        ...types.map((r) => ({ value: 'type:' + r.v, label: 'Pokémon type: ' + r.v, group: 'Pokémon type' })),
        ...categories.map((r) => ({ value: 'category:' + r.v, label: 'Item category: ' + r.v, group: 'Item category' })),
        ...pokemon.map((r) => ({ value: 'pokemon:' + r.v, label: r.n + ' · Pokémon #' + r.v, group: 'Pokémon' })),
        ...items.map((r) => ({ value: 'item:' + r.v, label: r.n + ' · item #' + r.v, group: 'Item' })),
      ],
    });
  });
  router.get('/admin/coupon-runs', async (req, res) => {
    res.json({
      items: await rows(
        pool,
        `SELECT r.id,p.config->>'$.name' name,r.cutoff,r.status,r.reason,r.issued,r.attempts
      FROM coupon_runs r JOIN promotions p ON p.id=r.promotion_id ORDER BY r.cutoff DESC LIMIT 100`,
      ),
    });
  });
  router.post('/admin/coupon-runs/:id/retry', async (req, res) => {
    res.status(202).json(
      await command(pool, req, res.locals.actor, async (db) => {
        const [result] = await db.execute<import('mysql2').ResultSetHeader>(
          "UPDATE coupon_runs SET status='PENDING',reason=NULL WHERE id=? AND status='FAILED'",
          [req.params.id],
        );
        if (!result.affectedRows) reject('REQUEST_CONFLICT');
        return { status: 'PENDING' };
      }),
    );
  });
  router.get('/admin/promotions/:id/preview', async (req, res) => {
    res.json(
      await transaction(pool, async (db) => {
        const [plan] = await rows(
          db,
          'SELECT config FROM promotions WHERE id=?',
          [req.params.id],
        );
        if (!plan || plan.config.mode !== 'TIER')
          reject('VALIDATION_ERROR', 400);
        const c: Campaign = plan.config;
        const cutoff = cutoffs(c, Date.parse(c.startsAt) + 32 * day)[0];
        if (!cutoff) reject('VALIDATION_ERROR', 400);
        const list = await recipients(db, c, cutoff);
        const coupons = list.reduce((sum, r) => sum + r.quantity, 0);
        const cap =
          c.kind === 'FIXED' ? Math.min(c.value, c.cap ?? c.value) : c.cap;
        return {
          cutoff,
          accounts: list.length,
          coupons,
          budget: cap ? Math.min(c.quota ?? coupons, coupons) * cap : null,
        };
      }),
    );
  });
  router.get('/admin/promotions', async (req, res) => {
    res.json({
      items: await rows(
        pool,
        'SELECT id,version,state,config FROM promotions ORDER BY created_at DESC',
      ),
    });
  });
  router.post('/admin/promotions', async (req, res) => {
    res.json(
      await command(pool, req, res.locals.actor, async (db) => {
        const config = req.body;
        validate(config);
        const id = randomUUID();
        await db.execute('INSERT INTO promotions(id,config) VALUES(?,?)', [
          id,
          JSON.stringify(config),
        ]);
        return { id, version: 1, state: 'DRAFT' };
      }),
    );
  });
  router.post(
    [
      '/admin/promotions/:id/edit',
      '/admin/promotions/:id/publish',
      '/admin/promotions/:id/pause',
      '/admin/promotions/:id/resume',
    ],
    async (req, res) => {
      res.json(
        await command(pool, req, res.locals.actor, async (db) => {
          const [p] = await rows(
            db,
            'SELECT * FROM promotions WHERE id=? FOR UPDATE',
            [req.params.id],
          );
          if (!p) reject('VALIDATION_ERROR', 404);
          version(req, p.version);
          const action = req.path.split('/').pop();
          if (
            p.state !==
            (action === 'pause'
              ? 'PUBLISHED'
              : action === 'resume'
                ? 'PAUSED'
                : 'DRAFT')
          )
            reject('VERSION_CONFLICT', 412);
          const state =
            action === 'edit'
              ? 'DRAFT'
              : action === 'pause'
                ? 'PAUSED'
                : 'PUBLISHED';
          const config = action === 'edit' ? req.body : p.config;
          validate(config);
          try {
            await db.execute(
              'UPDATE promotions SET state=?,version=version+1,config=?,code=? WHERE id=?',
              [
                state,
                JSON.stringify(config),
                state === 'DRAFT' ? null : (config.code ?? null),
                p.id,
              ],
            );
          } catch (e) {
            if ((e as { code: string }).code === 'ER_DUP_ENTRY')
              reject('REQUEST_CONFLICT');
            throw e;
          }
          return { id: p.id, state, version: p.version + 1 };
        }),
      );
    },
  );
}
export async function publicCampaigns(pool: Pool) {
  const list = await rows(
    pool,
    "SELECT id,config FROM promotions WHERE state='PUBLISHED'",
  );
  return {
    items: list
      .filter((p) => active(p.config) && p.config.mode !== 'TIER')
      .map(({ id, config: c }) => ({
        id,
        name: c.name,
        mode: c.mode,
        code: c.code,
        kind: c.kind,
        value: c.value,
        startsAt: c.startsAt,
        endsAt: c.endsAt,
        include: c.include,
        exclude: c.exclude,
        tiers: c.tiers,
        kyc: c.kyc,
        minimum: c.minimum,
        cap: c.cap,
        newDays: c.newDays,
        firstOnly: c.firstOnly,
      })),
  };
}
