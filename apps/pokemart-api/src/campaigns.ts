import { randomUUID } from 'node:crypto';
import type { Router } from 'express';
import type { Pool } from 'mysql2/promise';
import { reject, rows, transaction, command, version } from './commerce.js';
import { member, localDay } from './membership.js';
import { validate, type Campaign } from './pricing.js';

const active = (config: Campaign) =>
  Date.parse(config.startsAt) <= Date.now() &&
  Date.now() < Date.parse(config.endsAt);
export async function distribute(pool: Pool, only?: string) {
  const plans = (
    await rows(
      pool,
      "SELECT * FROM promotions WHERE state='PUBLISHED' AND config->>'$.mode'='TIER'",
    )
  ).filter((p) => active(p.config));
  if (!plans.length) return;
  const users = await rows(
    pool,
    'SELECT user_id FROM users WHERE is_active=1 AND (? IS NULL OR user_id=?)',
    [only ?? null, only ?? null],
  );
  for (const { user_id: user } of users)
    await transaction(pool, async (db) => {
      await rows(
        db,
        'SELECT balance FROM user_wallet WHERE user_id=? FOR UPDATE',
        [user],
      );
      const profile = await member(db, user, new Date(), true);
      const index = ['BRONZE', 'SILVER', 'GOLD'].indexOf(profile.tier);
      for (const plan of plans) {
        const [live] = await rows(
          db,
          'SELECT state,version FROM promotions WHERE id=? FOR SHARE',
          [plan.id],
        );
        if (
          live?.version !== plan.version ||
          live.state !== 'PUBLISHED' ||
          !active(plan.config)
        )
          continue;
        for (let slot = 0; slot < plan.config.grants[index]; slot++) {
          await db.execute(
            'INSERT IGNORE INTO coupon_grants(id,promotion_id,user_id,code,period_start,tier,slot) VALUES(?,?,?,?,?,?,?)',
            [
              randomUUID(),
              plan.id,
              user,
              'MEM-' + randomUUID().replaceAll('-', '').toUpperCase(),
              localDay(profile.periodStart),
              profile.tier,
              slot,
            ],
          );
        }
      }
    });
}
export function campaigns(router: Router, pool: Pool) {
  router.get('/me/coupons', async (req, res) => {
    const user = res.locals.actor;
    await distribute(pool, user);
    const list = await rows(
      pool,
      'SELECT g.code,g.tier,g.used_at usedAt,p.config,p.state FROM coupon_grants g JOIN promotions p ON p.id=g.promotion_id WHERE g.user_id=? ORDER BY period_start DESC',
      [user],
    );
    res.json({
      items: list.map((g) => ({
        code: g.code,
        tier: g.tier,
        name: g.config.name,
        endsAt: g.config.endsAt,
        state: g.usedAt
          ? 'USED'
          : g.state === 'PUBLISHED' && active(g.config)
            ? 'AVAILABLE'
            : 'INACTIVE',
      })),
    });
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
