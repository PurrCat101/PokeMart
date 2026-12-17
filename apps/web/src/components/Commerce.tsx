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
  const [pending, remember] = useState({ hash: '', key: '' });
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
    const key = pending.hash === hash ? pending.key : crypto.randomUUID();
    remember({ hash, key });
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
      remember({ hash: '', key: '' });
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
          <details>
            <summary className="cursor-pointer font-semibold">
              My coupons
            </summary>
            <Resource<{
              items: {
                code: string;
                name: string;
                endsAt: string;
                state: string;
              }[];
            }> path="/api/me/coupons">
              {({ items }) =>
                items.length ? (
                  items.map((c) => (
                    <div
                      className="my-2 border-t border-line pt-2"
                      key={c.code}
                    >
                      <p>
                        {c.name} · {c.state} · until{' '}
                        {new Date(c.endsAt).toLocaleString()}
                      </p>
                      <code className="break-all select-all">{c.code}</code>
                    </div>
                  ))
                ) : (
                  <p>No coupons yet.</p>
                )
              }
            </Resource>
          </details>
          <Queue />
          {p.role && <Marketing />}
          {p.role === 'ADMIN' && <Queue admin />}
        </>
      )}
    </Resource>
  );
}

type Config = {
  name: string;
  mode: string;
  code?: string;
  kind: string;
  value: number;
  startsAt: string;
  endsAt: string;
  include: string[];
  exclude: string[];
  minimum: number;
  priority: number;
  quota?: number;
  perUser?: number;
  cap?: number;
  newDays?: number;
  firstOnly?: boolean;
  tiers?: string[];
  kyc?: number[];
  grants?: number[];
  schedule?: string;
  issueTime?: string;
  validityDays?: number;
  monthEnd?: boolean;
};
type Promotion = { id: string; config: Config; version: number; state: string };
const campaignPath = '/api/admin/promotions';
const tiers = ['BRONZE', 'SILVER', 'GOLD'];
const bangkok = (value?: string) =>
  value
    ? new Date(Date.parse(value) + 25200000).toISOString().slice(0, 16)
    : '';
function Marketing() {
  const [draft, setDraft] = useState<Promotion>();
  return (
    <details>
      <summary className="cursor-pointer font-semibold">
        Manage promotions
      </summary>
      <details>
        <summary className="cursor-pointer">Coupon runs</summary>
        <Resource<{
          items: {
            id: string;
            name: string;
            status: string;
            issued: number;
            cutoff: string;
            reason: string;
          }[];
        }> path="/api/admin/coupon-runs">
          {({ items }, send, reload) => (
            <>
              <button onClick={reload} className="underline">
                Refresh runs
              </button>
              {items.map((r) => (
                <p key={r.id}>
                  {r.name} · {bangkok(r.cutoff)} · {r.issued} issued ·{' '}
                  {r.status} {r.reason}{' '}
                  {r.status === 'FAILED' && (
                    <button
                      className="underline"
                      onClick={() =>
                        send('/api/admin/coupon-runs/' + r.id + '/retry', {})
                      }
                    >
                      Retry
                    </button>
                  )}
                </p>
              ))}
            </>
          )}
        </Resource>
      </details>
      <Resource<{ items: Promotion[] }> path={campaignPath}>
        {({ items }, send) => (
          <>
            <button className="underline" onClick={() => setDraft(undefined)}>
              New campaign
            </button>
            <CampaignEditor
              key={draft?.id ?? 'new'}
              draft={draft}
              send={send}
              done={() => setDraft(undefined)}
            />
            {items.map((p) => {
              const action =
                p.state === 'PUBLISHED'
                  ? 'pause'
                  : p.state === 'PAUSED'
                    ? 'resume'
                    : 'publish';
              return (
                <div key={p.id} className="space-y-2 border-t border-line pt-3">
                  <p className="font-semibold">
                    {p.config.name} · {p.state}
                  </p>
                  <p>
                    {p.config.mode} ·{' '}
                    {p.config.kind === 'PERCENT'
                      ? p.config.value / 100 + '%'
                      : money(p.config.value)}{' '}
                    · {p.config.include.join(', ')}
                  </p>
                  <p>
                    {bangkok(p.config.startsAt)} – {bangkok(p.config.endsAt)}{' '}
                    Bangkok
                  </p>
                  {p.config.mode === 'TIER' && p.state === 'DRAFT' && (
                    <Resource<{
                      accounts: number;
                      coupons: number;
                      budget: number | null;
                    }>
                      path={campaignPath + '/' + p.id + '/preview'}
                      key={p.version}
                    >
                      {(v) => (
                        <p>
                          First run estimate · {v.accounts} accounts ·{' '}
                          {v.coupons} coupons ·{' '}
                          {v.budget === null ? 'Uncapped' : money(v.budget)}
                        </p>
                      )}
                    </Resource>
                  )}
                  {p.state === 'DRAFT' && (
                    <button
                      className="mr-4 underline"
                      onClick={() => setDraft(p)}
                    >
                      Edit draft
                    </button>
                  )}
                  <button
                    className="capitalize underline"
                    onClick={() => {
                      if (confirm(action + ' ' + p.config.name + '?'))
                        void send(
                          campaignPath + '/' + p.id + '/' + action,
                          {},
                          p.version,
                        );
                    }}
                  >
                    {action}
                  </button>
                </div>
              );
            })}
          </>
        )}
      </Resource>
    </details>
  );
}
function CampaignEditor({
  draft,
  send,
  done,
}: {
  draft?: Promotion;
  send: Send;
  done: () => void;
}) {
  const c = draft?.config;
  const [mode, change] = useState(c?.mode ?? 'AUTO');
  const [notice, setNotice] = useState('');
  return (
    <form
      className="space-y-3 rounded-md border border-line p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        const read = (k: string) => String(f.get(k) ?? '').trim();
        const list = (k: string) =>
          read(k)
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean);
        const selected = f.getAll('tiers');
        const kyc = f.getAll('kyc').map(Number);
        const data = {
          name: read('name'),
          mode,
          code: mode === 'CODE' ? read('code').toUpperCase() : undefined,
          startsAt: read('startsAt') + '+07:00',
          endsAt: read('endsAt') + '+07:00',
          kind: read('kind'),
          value: Number(read('value')),
          include: list('include'),
          exclude: list('exclude'),
          minimum: Number(read('minimum')),
          priority: Number(read('priority')),
          ...Object.fromEntries(
            ['cap', 'quota', 'perUser', 'newDays']
              .filter((k) => read(k))
              .map((k) => [k, Number(read(k))]),
          ),
          firstOnly: f.has('firstOnly'),
          tiers: selected.length ? selected : undefined,
          kyc: kyc.length ? kyc : undefined,
          ...(mode === 'TIER'
            ? {
                schedule: read('schedule'),
                issueTime: read('issueTime'),
                validityDays: Number(read('validityDays')),
                monthEnd: f.has('monthEnd'),
              }
            : {}),
          grants:
            mode === 'TIER' ? tiers.map((t) => Number(read(t))) : undefined,
        };
        setNotice('');
        if (
          await send(
            campaignPath + (draft ? '/' + draft.id + '/edit' : ''),
            data,
            draft?.version,
          )
        ) {
          form.reset();
          change('AUTO');
          setNotice('Draft saved. Review the dates before publishing.');
          done();
        }
      }}
    >
      <h3 className="font-semibold">{draft ? 'Edit draft' : 'New campaign'}</h3>
      <label>
        Campaign name
        <input
          className={field}
          required
          maxLength={80}
          name="name"
          defaultValue={c?.name}
        />
      </label>
      <label>
        Offer
        <select
          className={field}
          value={mode}
          onChange={(e) => change(e.target.value)}
        >
          <option value="AUTO">Automatic discount</option>
          <option value="CODE">Shared code</option>
          <option value="TIER">Personal coupons</option>
        </select>
      </label>
      {mode === 'CODE' && (
        <label>
          Code
          <input
            className={field}
            name="code"
            required
            pattern="[a-zA-Z0-9\\-]{3,32}"
            defaultValue={c?.code}
          />
        </label>
      )}
      {mode === 'TIER' && (
        <div className="grid gap-2 sm:grid-cols-2">
          <label>
            Issue schedule
            <select
              className={field}
              name="schedule"
              defaultValue={c?.schedule ?? 'ONCE'}
            >
              <option value="ONCE">Once at start</option>
              <option value="MONTHLY">First of each month</option>
            </select>
          </label>
          <label>
            Monthly time (Bangkok)
            <input
              name="issueTime"
              className={field}
              type="time"
              required
              defaultValue={c?.issueTime ?? '00:05'}
            />
          </label>
          <label>
            Valid for days
            <input
              name="validityDays"
              className={field}
              required
              type="number"
              min={1}
              max={365}
              defaultValue={c?.validityDays ?? 30}
            />
          </label>
          <label>
            <input
              name="monthEnd"
              type="checkbox"
              defaultChecked={c?.monthEnd}
            />{' '}
            Expire at month end
          </label>
        </div>
      )}
      {mode === 'TIER' && (
        <div className="grid grid-cols-3 gap-2">
          {tiers.map((t, i) => (
            <label key={t}>
              {t} coupons
              <input
                className={field}
                required
                type="number"
                min={0}
                max={20}
                name={t}
                defaultValue={c?.grants?.[i] ?? i + 1}
              />
            </label>
          ))}
        </div>
      )}
      <div className="grid gap-2 sm:grid-cols-2">
        {(['startsAt', 'endsAt'] as const).map((k, i) => (
          <label key={k}>
            {i ? 'End' : 'Start'} (Bangkok)
            <input
              type="datetime-local"
              className={field}
              name={k}
              required
              defaultValue={bangkok(c?.[k])}
            />
          </label>
        ))}
        <label>
          Discount
          <select className={field} name="kind" defaultValue={c?.kind}>
            <option value="FIXED">Fixed amount</option>
            <option value="PERCENT">Basis points (100 = 1%)</option>
          </select>
        </label>
        {(
          [
            'value',
            'minimum',
            'priority',
            'cap',
            'quota',
            'perUser',
            'newDays',
          ] as const
        ).map((k, i) => (
          <label key={k}>
            {
              [
                'Amount or basis points',
                'Minimum spend',
                'Priority',
                'Discount cap',
                'Total uses',
                'Uses per account',
                'Account age under (days)',
              ][i]
            }
            <input
              type="number"
              min={i === 1 || i === 2 ? 0 : 1}
              required={i === 0}
              className={field}
              name={k}
              defaultValue={c?.[k]}
            />
          </label>
        ))}
      </div>
      <p className="text-fg-muted">
        Separate targets with commas. Use all, item, pokemon, item:5,
        pokemon:25, category:medicine or type:water.
      </p>
      <label>
        Include
        <input
          required
          className={field}
          name="include"
          defaultValue={c?.include.join(', ') ?? 'all'}
        />
      </label>
      <label>
        Exclude
        <input
          className={field}
          name="exclude"
          defaultValue={c?.exclude.join(', ')}
        />
      </label>
      <p>Leave groups unchecked to allow all.</p>
      <div className="flex flex-wrap gap-3">
        {tiers.map((t) => (
          <label key={t}>
            <input
              type="checkbox"
              name="tiers"
              value={t}
              defaultChecked={c?.tiers?.includes(t)}
            />{' '}
            {t}
          </label>
        ))}
      </div>
      <div className="flex flex-wrap gap-3">
        {[0, 1, 2].map((t) => (
          <label key={t}>
            <input
              type="checkbox"
              name="kyc"
              value={t}
              defaultChecked={c?.kyc?.includes(t)}
            />{' '}
            KYC {t}
          </label>
        ))}
      </div>
      <label className="block">
        <input type="checkbox" name="firstOnly" defaultChecked={c?.firstOnly} />{' '}
        First purchase only
      </label>
      <Button type="submit">Save draft</Button>
      {notice && <p role="status">{notice}</p>}
    </form>
  );
}
