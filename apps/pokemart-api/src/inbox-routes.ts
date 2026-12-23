import { Express } from 'express';
import { AppError } from './ledger.js';
import { validUuid } from './checkout-contract.js';
import { Row, pool } from './db.js';
import { pageParams, userId } from './http-support.js';
import { authenticate } from './auth/index.js';
export function registerInboxRoutes(app: Express) {
  // Inbox (specs/13-notifications.md, section 9). Rows are written by notification-service; this API reads them, groups the
  // shipment events of one checkout into one entry (same type and group_key), and sets read_at. Every query filters by the
  // caller's user_id, so another user's id is simply "not found". Each row keeps its own event for audit.
  const INBOX_GROUPS =
    'SELECT MIN(id) AS id, type, COALESCE(group_key, id) AS gk, COUNT(*) AS itemCount, SUM(read_at IS NULL) AS unread, MAX(read_at) AS lastReadAt, MAX(created_at) AS createdAt, MAX(reference_id) AS referenceId, MIN(title) AS title, MIN(body) AS body FROM notifications WHERE user_id=? GROUP BY type, gk';
  const GROUP_TEXT: Record<string, { title: string; body: (n: number) => string }> = {
    'shipment.label_created': {
      title: 'Shipping labels created',
      body: (n) => `${n} items in this order have labels`,
    },
    'shipment.delivered': { title: 'Delivered', body: (n) => `${n} items in this order have arrived` },
    'shipment.failed': {
      title: 'Shipment failed',
      body: (n) => `${n} items in this order could not be shipped`,
    },
  };
  function asInboxEntry(row: Row) {
    const count = Number(row.itemCount);
    const grouped = count > 1 && GROUP_TEXT[String(row.type)];
    const text = grouped
      ? { title: GROUP_TEXT[String(row.type)].title, body: GROUP_TEXT[String(row.type)].body(count) }
      : { title: String(row.title), body: String(row.body) };
    return {
      id: row.id,
      type: row.type,
      title: text.title,
      body: text.body,
      // A group points at its checkout; a single event points at its own purchase or checkout.
      referenceId: grouped ? row.gk : row.referenceId,
      itemCount: count,
      createdAt: new Date(row.createdAt).toISOString(),
      readAt: Number(row.unread) === 0 && row.lastReadAt ? new Date(row.lastReadAt).toISOString() : null,
    };
  }
  app.get('/pokemart/v1/notifications', authenticate, async (req, res, next) => {
    try {
      const id = userId(res);
      const { limit, offset } = pageParams(req);
      const [countRows] = await pool.query(
        'SELECT COUNT(*) AS count, SUM(unread > 0) AS unreadGroups FROM (SELECT SUM(read_at IS NULL) AS unread FROM notifications WHERE user_id=? GROUP BY type, COALESCE(group_key, id)) g',
        [id],
      );
      const [rows] = await pool.query(
        `SELECT * FROM (${INBOX_GROUPS}) g ORDER BY createdAt DESC, id DESC LIMIT ? OFFSET ?`,
        [id, limit, offset],
      );
      const counts = (countRows as Row[])[0];
      res.json({
        count: Number(counts.count),
        unreadCount: Number(counts.unreadGroups ?? 0),
        limit,
        offset,
        results: (rows as Row[]).map(asInboxEntry),
      });
    } catch (error) {
      next(error);
    }
  });
  app.post('/pokemart/v1/notifications/read-all', authenticate, async (_req, res, next) => {
    try {
      await pool.query('UPDATE notifications SET read_at=NOW(3) WHERE user_id=? AND read_at IS NULL', [
        userId(res),
      ]);
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });
  app.post('/pokemart/v1/notifications/:id/read', authenticate, async (req, res, next) => {
    try {
      const id = userId(res);
      const notificationId = req.params.id;
      if (typeof notificationId !== 'string' || !validUuid.test(notificationId))
        throw new AppError(400, 'VALIDATION_ERROR', 'Request validation failed', [
          { field: 'id', message: 'must be a UUID' },
        ]);
      // The id may be any row of a group: mark every row of that group (same type and checkout) as read.
      const [rows] = await pool.query(
        'SELECT type, COALESCE(group_key, id) AS gk FROM notifications WHERE id=? AND user_id=?',
        [notificationId, id],
      );
      const row = (rows as Row[])[0];
      if (!row) throw new AppError(404, 'NOTIFICATION_NOT_FOUND', 'Notification not found');
      await pool.query(
        'UPDATE notifications SET read_at=COALESCE(read_at, NOW(3)) WHERE user_id=? AND type=? AND COALESCE(group_key, id)=?',
        [id, row.type, row.gk],
      );
      res.status(204).end();
    } catch (error) {
      next(error);
    }
  });
}
