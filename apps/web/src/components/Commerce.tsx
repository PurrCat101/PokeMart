'use client';
import { useState, useEffect, type ReactNode } from 'react';
import { request } from '../lib/api';
import { Button, Skeleton, money } from './ui';

export const field =
  'block w-full rounded-md border border-line bg-surface px-3 py-2 text-sm';
type Send = (
  action: string,
  data: object,
  version?: number,
) => Promise<boolean>;
export function Resource<T>({
  path,
  children,
  refresh,
}: {
  path: string;
  children: (data: T, send: Send, reload: () => void) => ReactNode;
  refresh?: () => void;
}) {
  const [data, set] = useState<T>();
  const [rev, bump] = useState(0);
  const reload = () => bump((n) => n + 1);
  const [error, fail] = useState('');
  const [busy, wait] = useState(false);
  const [pending,remember] = useState({ hash: '', key: '' });
  useEffect(() => {
    let active = true;
    request<T>(path)
      .then((result) => {
        if (active) {
          set(result);
          fail('');
        }
      })
      .catch(() => {
        if (active) fail('Could not load details.');
      });
    return () => {
      active = false;
    };
  }, [path, rev]);
  const send: Send = async (action, body, v) => {
    const hash = JSON.stringify([action, body, v]);
    const key=pending.hash===hash?pending.key:crypto.randomUUID();
    remember({hash,key});
    wait(true);
    try {
      await request(action, {
        method: 'POST',
        headers: {
          'Idempotency-Key': key,
          ...(v ? { 'If-Match': String(v) } : {}),
        },
        body: JSON.stringify(body),
      });
      remember({hash:'',key:''});
      reload();
      refresh?.();
      return true;
    } catch (e) {
      fail(e instanceof Error ? e.message : 'Save failed');
      return false;
    } finally {
      wait(false);
    }
  };
  return (
    <fieldset disabled={busy} className="min-w-0 space-y-3 text-sm">
      {error && (
        <p role="alert">
          {error}{' '}
          <button type="button" className="underline" onClick={reload}>
            Reload
          </button>
        </p>
      )}
      {data
        ? children(data, send, reload)
        : !error && <Skeleton className="h-12 w-full" />}
    </fieldset>
  );
}
type Claim = {
  claimId: string;
  purchaseId: string;
  status: string;
  version: number;
  quantity: number;
  reasonCode: string;
  description: string;
  maximum: number;
  decision: string;
  customerReason: string;
  refundAmount: number;
  messages: { message: string }[];
};
function ClaimDetails({ id, admin = false }: { id: string; admin?: boolean }) {
  const path = (admin ? '/api/admin' : '/api/me') + '/claims/' + id;
  const [decision, choose] = useState('DENIED');
  return (
    <Resource<Claim> path={path}>
      {(c, send, reload) => (
        <>
          <p className="break-words">
            {c.reasonCode} · {c.quantity} units · {c.status}{' '}
            <button className="underline" onClick={reload}>
              Refresh
            </button>
          </p>
          <p>{c.description}</p>
          {c.messages.map((m, i) => (
            <p className="border-l-2 border-line pl-3" key={i}>
              {m.message}
            </p>
          ))}
          {c.decision && (
            <p>
              {c.decision} · {money(c.refundAmount)} · {c.customerReason}
            </p>
          )}
          {admin && c.status === 'OPEN' && (
            <Button onClick={() => send(path + '/review', {}, c.version)}>
              Start review
            </Button>
          )}
          {((admin && c.status === 'IN_REVIEW') ||
            (!admin && c.status === 'NEEDS_INFO')) && (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                void send(
                  path + (admin ? '/request-info' : '/responses'),
                  { message: new FormData(e.currentTarget).get('message') },
                  c.version,
                );
              }}
            >
              <label>
                Message
                <textarea
                  name="message"
                  className={field}
                  required
                  maxLength={1000}
                />
              </label>
              <Button type="submit">
                {admin ? 'Request information' : 'Reply'}
              </Button>
            </form>
          )}
          {admin && c.status === 'IN_REVIEW' && (
            <form
              className="space-y-2 border-t border-line pt-3"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const returnedQty = Number(f.get('returned')),
                  missingQty = Number(f.get('missing'));
                const refundAmount =
                  decision === 'DENIED'
                    ? 0
                    : decision === 'FULL_REFUND'
                      ? c.maximum
                      : Number(f.get('amount'));
                if (
                  confirm(
                    'Finalize ' +
                      decision +
                      ' for ' +
                      money(refundAmount) +
                      '?',
                  )
                )
                  void send(
                    path + '/decision',
                    {
                      decision,
                      refundAmount,
                      returnedQty,
                      missingQty,
                      restockQty: Number(f.get('restock')),
                      returnStatus: returnedQty
                        ? 'RECEIVED'
                        : missingQty
                          ? 'LOST'
                          : 'NOT_REQUIRED',
                      customerReason: f.get('reason'),
                    },
                    c.version,
                  );
              }}
            >
              <label>
                Decision · maximum {money(c.maximum)}
                <select
                  value={decision}
                  onChange={(e) => choose(e.target.value)}
                  className={field}
                >
                  <option>DENIED</option>
                  <option>PARTIAL_REFUND</option>
                  <option>FULL_REFUND</option>
                </select>
              </label>
              {decision === 'PARTIAL_REFUND' && (
                <label>
                  Amount
                  <input
                    required
                    type="number"
                    min={1}
                    max={c.maximum - 1}
                    name="amount"
                    className={field}
                  />
                </label>
              )}
              <div className="grid grid-cols-3 gap-2">
                {['returned', 'missing', 'restock'].map((n) => (
                  <label key={n}>
                    {n}
                    <input
                      required
                      name={n}
                      className={field}
                      type="number"
                      min={0}
                      max={c.quantity}
                      defaultValue={0}
                    />
                  </label>
                ))}
              </div>
              <label>
                Reason for customer
                <textarea
                  className={field}
                  required
                  name="reason"
                  maxLength={1000}
                />
              </label>
              <Button type="submit">Finalize decision</Button>
            </form>
          )}
        </>
      )}
    </Resource>
  );
}
export function Receipt({ id, quantity }: { id: string; quantity: number }) {
  const path = '/api/purchases/' + id;
  return (
    <Resource<{
      state: string;
      confirmBy: string;
      claimId: string;
      version: number;
    }>
      path={path + '/receipt'}
    >
      {(r, send) =>
        r.claimId ? (
          <ClaimDetails id={r.claimId} />
        ) : r.state === 'AWAITING_CONFIRMATION' ? (
          <>
            <p>
              Confirm or report a problem by{' '}
              {new Date(r.confirmBy).toLocaleString()}. After this date the
              delivery is accepted automatically.
            </p>
            <Button
              onClick={() => {
                if (confirm('Accept this delivery and close the claim window?'))
                  void send(path + '/accept', {}, r.version);
              }}
            >
              Accept delivery
            </Button>
            <details>
              <summary className="cursor-pointer underline">
                Report a problem
              </summary>
              <form
                className="space-y-3 py-2"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void send(
                    path + '/claims',
                    {
                      quantity: Number(f.get('quantity')),
                      reasonCode: f.get('reason'),
                      description: f.get('description'),
                    },
                    r.version,
                  );
                }}
              >
                <label>
                  Reason
                  <select name="reason" className={field}>
                    {['DAMAGED', 'MISSING', 'WRONG_ITEM', 'NOT_RECEIVED'].map(
                      (x) => (
                        <option key={x}>{x}</option>
                      ),
                    )}
                  </select>
                </label>
                <label>
                  Units
                  <input
                    className={field}
                    name="quantity"
                    required
                    type="number"
                    min={1}
                    max={quantity}
                    defaultValue={quantity}
                  />
                </label>
                <label>
                  Description
                  <textarea
                    required
                    maxLength={1000}
                    name="description"
                    className={field}
                  />
                </label>
                <Button type="submit">Submit claim</Button>
              </form>
            </details>
          </>
        ) : (
          <p>Receipt · {r.state}</p>
        )
      }
    </Resource>
  );
}
function Queue({ admin = false }: { admin?: boolean }) {
  const [id, open] = useState('');
  return (
    <details>
      <summary className="cursor-pointer font-semibold">
        {admin ? 'Review claims' : 'My claims'}
      </summary>
      <Resource<{ items: Claim[] }>
        path={admin ? '/api/admin/claims' : '/api/me/claims'}
      >
        {({ items }, _, reload) => (
          <>
            <button className="underline" onClick={reload}>
              Refresh list
            </button>
            {!items.length && <p>No claims.</p>}
            {items.map((c) => (
              <div key={c.claimId} className="border-t border-line py-2">
                <button
                  className="break-all text-left"
                  onClick={() => open(id === c.claimId ? '' : c.claimId)}
                >
                  {c.status} · {c.purchaseId}
                </button>
                {id === c.claimId && <ClaimDetails id={id} admin={admin} />}
              </div>
            ))}
          </>
        )}
      </Resource>
    </details>
  );
}
type Profile = {
  tier: string;
  role: string;
  pointsBalance: number;
  nextEvaluationAt: string;
  projectedTier: string;
  progress: { orderCount: number; netSpend: number };
};
export function Membership() {
  return (
    <Resource<Profile> path="/api/membership">
      {(p) => (
        <>
          <p className="text-lg font-semibold">
            {p.tier} · {p.pointsBalance} points
          </p>
          <p>
            {p.progress.orderCount} completed orders ·{' '}
            {money(p.progress.netSpend)} eligible this half-year
          </p>
          <p>
            Projected {p.projectedTier} on{' '}
            {new Date(p.nextEvaluationAt).toLocaleDateString('en-GB', {
              timeZone: 'Asia/Bangkok',
            })}
            . Points reset every 1 January.
          </p>
          <details>
            <summary className="cursor-pointer">Recent points</summary>
            <Resource<{
              items: { earnedPoints: number; sourceId: string }[];
            }> path="/api/loyalty/transactions">
              {(d) =>
                d.items.length ? (
                  d.items.map((e) => (
                    <p className="break-all" key={e.sourceId}>
                      +{e.earnedPoints} · {e.sourceId}
                    </p>
                  ))
                ) : (
                  <p>No points this year.</p>
                )
              }
            </Resource>
          </details>
          <Queue />
          {p.role === 'ADMIN' && <Queue admin />}
        </>
      )}
    </Resource>
  );
}
