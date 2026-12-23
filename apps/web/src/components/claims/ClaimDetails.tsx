'use client';
import { useState } from 'react';
import { Resource, field } from '../Resource';
import { Button, StatusBadge, money } from '../ui';

export type Claim = {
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
export function ClaimDetails({ id, admin = false }: { id: string; admin?: boolean }) {
  const path = (admin ? '/api/admin' : '/api/me') + '/claims/' + id;
  const [decision, choose] = useState('DENIED');
  return (
    <Resource<Claim> path={path} revalidate>
      {(c, send, reload) => (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="break-words text-sm">
              <span className="font-semibold">{c.reasonCode.replaceAll('_', ' ')}</span> ·{' '}
              <span className="font-mono tabular-nums">{c.quantity}</span> units
            </p>
            <span className="flex items-center gap-2">
              <StatusBadge state={c.status} />
              {admin && (
                <Button size="sm" variant="ghost" onClick={reload}>
                  Refresh
                </Button>
              )}
            </span>
          </div>
          <p className="rounded-md bg-surface-2 px-3 py-2 text-sm">{c.description}</p>
          {c.messages.length > 0 && (
            <ul className="space-y-2">
              {c.messages.map((m, i) => (
                <li className="border-l-2 border-line-strong pl-3 text-sm" key={i}>
                  {m.message}
                </li>
              ))}
            </ul>
          )}
          {c.decision && (
            <p className="rounded-md border border-line px-3 py-2 text-sm">
              <span className="font-semibold">{c.decision.replaceAll('_', ' ')}</span> ·{' '}
              <span className="font-mono tabular-nums">{money(c.refundAmount)}</span> · {c.customerReason}
            </p>
          )}
          {admin && c.status === 'OPEN' && (
            <Button onClick={() => send(path + '/review', {}, c.version)}>Start review</Button>
          )}
          {((admin && c.status === 'IN_REVIEW') || (!admin && c.status === 'NEEDS_INFO')) && (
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
                <textarea name="message" className={field} required maxLength={1000} />
              </label>
              <Button type="submit">{admin ? 'Request information' : 'Reply'}</Button>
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
                if (confirm('Finalize ' + decision + ' for ' + money(refundAmount) + '?'))
                  void send(
                    path + '/decision',
                    {
                      decision,
                      refundAmount,
                      returnedQty,
                      missingQty,
                      restockQty: Number(f.get('restock')),
                      returnStatus: returnedQty ? 'RECEIVED' : missingQty ? 'LOST' : 'NOT_REQUIRED',
                      customerReason: f.get('reason'),
                    },
                    c.version,
                  );
              }}
            >
              <label>
                Decision · maximum {money(c.maximum)}
                <select value={decision} onChange={(e) => choose(e.target.value)} className={field}>
                  <option>DENIED</option>
                  <option>PARTIAL_REFUND</option>
                  <option>FULL_REFUND</option>
                </select>
              </label>
              {decision === 'PARTIAL_REFUND' && (
                <label>
                  Amount
                  <input required type="number" min={1} max={c.maximum - 1} name="amount" className={field} />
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
                <textarea className={field} required name="reason" maxLength={1000} />
              </label>
              <Button type="submit">Finalize decision</Button>
            </form>
          )}
        </>
      )}
    </Resource>
  );
}
