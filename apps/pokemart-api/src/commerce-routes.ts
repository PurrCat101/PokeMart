import {campaigns,publicCampaigns} from './campaigns.js';
import { Router } from 'express';
import type { Pool } from 'mysql2/promise';
import { command, reject, role, rows, transaction } from './commerce.js';
import { claims, expireReceipts, respond, review } from './receipts.js';
import { defaults, localDay, member, period, policy } from './membership.js';

export function commerceRoutes(
  pool: Pool,
  authenticate: import('express').RequestHandler,
) {
  const router = Router({ caseSensitive: true, strict: true });
  router.get('/promotions',async(req,res)=>{res.json(await publicCampaigns(pool))});
  router.use((req, res, next) =>
    /^\/(membership|loyalty|me\/coupons|admin|me\/claims|purchases\/[^/]+\/(accept|receipt|claims))(\/|$)/.test(
      req.path,
    )
      ? authenticate(req, res, next)
      : next('router'),
  );
  router.use(async (req, res, next) => {
    const user = res.locals.user.userId;
    res.locals.actor = user;
    if (req.method !== 'GET' && !req.is('application/json'))
      reject('UNSUPPORTED_MEDIA_TYPE', 415);
    if (req.path.startsWith('/admin/')) {
      const rights = await role(pool, user);
      if (
        rights !== 'ADMIN' &&
        !(
          rights === 'MARKETING' &&
          /^\/admin\/(promotions|coupon-plans|coupon-runs|catalog-options)/.test(req.path)
        )
      )
        reject('ADMIN_FORBIDDEN', 403);
      res.locals.role = rights;
    }
    next();
  });
  router.get('/membership', async (req, res) => {
    const user = res.locals.actor;
    await expireReceipts(pool, user);
    res.json({
      ...(await transaction(pool, (db) => member(db, user, new Date()))),
      role: (await role(pool, user)) ?? null,
    });
  });
  router.get('/loyalty/transactions', async (req, res) => {
    const year = Number(req.query.year ?? period(new Date()).year);
    const limit = Number(req.query.limit ?? 20);
    const offset = Number(req.query.cursor ?? 0);
    if (
      ![year, limit, offset].every(Number.isSafeInteger) ||
      year < 2000 ||
      year > 9998 ||
      limit < 1 ||
      limit > 100 ||
      offset < 0
    )
      reject('VALIDATION_ERROR', 400);
    const start = Date.UTC(year, 0, 1) - 25200000;
    const entries = await rows(
      pool,
      `SELECT source_kind sourceKind,source_id sourceId,completed_at occurredAt,earned_points earnedPoints,balance_after balanceAfter
      FROM membership_qualifications WHERE user_id=? AND completed_at>=? AND completed_at<? AND earned_points>0
      ORDER BY completed_at DESC,source_id DESC LIMIT ? OFFSET ?`,
      [
        res.locals.actor,
        new Date(start),
        new Date(Date.UTC(year + 1, 0, 1) - 25200000),
        limit + 1,
        offset,
      ],
    );
    res.json({
      items: entries.slice(0, limit),
      nextCursor: entries.length > limit ? String(offset + limit) : null,
    });
  });
  router.get('/admin/membership-policies', async (req, res) => {
    const p = period(new Date());
    res.json(
      await transaction(pool, async (db) => ({
        current: await policy(db, p.start),
        next: await policy(db, p.end),
        effectiveFrom: localDay(p.end),
      })),
    );
  });
  router.post('/admin/membership-policies', async (req, res) => {
    res.status(201).json(
      await command(pool, req, res.locals.actor, async (db) => {
        const { levels, effectiveFrom } = req.body;
        if (
          !Array.isArray(levels) ||
          levels.length !== 3 ||
          effectiveFrom !== localDay(period(new Date()).end)
        )
          reject('VALIDATION_ERROR', 400);
        for (const [i, l] of levels.entries()) {
          if (
            l?.tier !== defaults[i].tier ||
            !['spend', 'orders', 'points'].every(
              (k) =>
                Number.isSafeInteger(l[k]) &&
                (i ? l[k] > levels[i - 1][k] : l[k] === 0),
            )
          )
            reject('VALIDATION_ERROR', 400);
        }
        const [result] = await db.execute<import('mysql2').ResultSetHeader>(
          'INSERT IGNORE INTO membership_policies VALUES (?,?,?)',
          [effectiveFrom, JSON.stringify(levels), res.locals.actor],
        );
        if (!result.affectedRows) reject('VERSION_CONFLICT', 412);
        return { effectiveFrom, levels };
      }),
    );
  });
  router.get('/purchases/:id/receipt', async (req, res) => {
    const [r] = await rows(
      pool,
      `SELECT COALESCE(r.state,'WAITING') state,r.confirm_by confirmBy,r.version,c.claim_id claimId,
      s.completed_at completedAt,s.qualifying_total qualifyingTotal,s.points_earned pointsEarned,s.refunded_total refundedTotal
      FROM purchases p LEFT JOIN purchase_receipts r ON p.id=r.purchase_id LEFT JOIN claims c ON c.purchase_id=p.id
      LEFT JOIN sales s ON s.source_kind=IF(p.checkout_id IS NULL,'PURCHASE','CHECKOUT') AND s.source_id=COALESCE(p.checkout_id,p.id)
      WHERE p.id=? AND p.user_id=?`,
      [req.params.id, res.locals.actor],
    );
    if (!r) reject('PURCHASE_NOT_FOUND', 404);
    res.json(r);
  });
  router.post(
    ['/purchases/:id/accept', '/purchases/:id/claims'],
    async (req, res) => {
      res
        .status(req.path.endsWith('/claims') ? 201 : 200)
        .json(
          await command(pool, req, res.locals.actor, (db) =>
            respond(db, req, res.locals.actor),
          ),
        );
    },
  );
  router.get(
    ['/me/claims', '/me/claims/:id', '/admin/claims', '/admin/claims/:id'],
    async (req, res) => {
      res.json(
        await claims(
          pool,
          req.path.startsWith('/admin/') ? null : res.locals.actor,
          req.params.id as string | undefined,
        ),
      );
    },
  );
  router.post(
    [
      '/me/claims/:id/responses',
      '/admin/claims/:id/review',
      '/admin/claims/:id/request-info',
      '/admin/claims/:id/decision',
    ],
    async (req, res) => {
      res.json(
        await command(pool, req, res.locals.actor, (db) =>
          review(db, req, res.locals.actor),
        ),
      );
    },
  );
  router.get('/admin/audit-log', async (req, res) => {
    res.json({
      items: await rows(
        pool,
        'SELECT id,actor,action,entity_id entityId,created_at createdAt FROM admin_audit_log ORDER BY id DESC LIMIT 100',
      ),
    });
  });
  campaigns(router,pool);
  return router;
}
