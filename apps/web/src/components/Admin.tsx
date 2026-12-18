'use client';
import { useState } from 'react';
import { Resource, field, type Send } from './Commerce';
import { Button, StatusBadge, cx, money } from './ui';
import { DateTimePicker } from './DateTimePicker';
import { TargetPicker } from './TargetPicker';

// Back office screens (specs/18-back-office.md). Each export is one page under /admin. The BFF checks the role on
// every request; the layout only decides what to show.

export type Config = {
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
export type Promotion = { id: string; config: Config; version: number; state: string };
const campaignPath = '/api/admin/promotions';
const tiers = ['BRONZE', 'SILVER', 'GOLD'];
const bangkok = (value?: string) =>
  value
    ? new Date(Date.parse(value) + 25200000).toISOString().slice(0, 16)
    : '';

export function PromotionsAdmin() {
  const [draft, setDraft] = useState<Promotion>();
  const [tab, setTab] = useState<'new' | 'list'>('new');
  const [saved, setSaved] = useState('');
  return (
    <Resource<{ items: Promotion[] }> path={campaignPath}>
      {({ items }, send) => (
        <div className="space-y-4">
          <div role="tablist" aria-label="Promotions" className="flex gap-1 border-b border-line">
            {(
              [
                ['new', draft ? 'Edit draft' : 'New campaign'],
                ['list', 'Campaigns (' + items.length + ')'],
              ] as const
            ).map(([id, text]) => (
              <button
                key={id}
                type="button"
                role="tab"
                id={'promo-tab-' + id}
                aria-selected={tab === id}
                aria-controls={'promo-panel-' + id}
                data-testid={'promo-tab-' + id}
                onClick={() => setTab(id)}
                className={cx(
                  '-mb-px border-b-2 px-4 py-2 text-sm font-semibold',
                  tab === id
                    ? 'border-brand text-fg'
                    : 'border-transparent text-fg-muted hover:text-fg',
                )}
              >
                {text}
              </button>
            ))}
          </div>
          {tab === 'new' ? (
            <section
              role="tabpanel"
              id="promo-panel-new"
              aria-labelledby="promo-tab-new"
              className="space-y-3"
            >
              {draft && (
                <div className="flex items-center justify-between rounded-md border border-line bg-surface-2 px-4 py-2 text-sm">
                  <p>
                    Editing <span className="font-semibold">{draft.config.name}</span>
                  </p>
                  <button type="button" className="underline" onClick={() => setDraft(undefined)}>
                    Start a new campaign instead
                  </button>
                </div>
              )}
              <CampaignEditor
                key={draft?.id ?? 'new'}
                draft={draft}
                send={send}
                done={() => {
                  setSaved('Draft saved. Review the dates before publishing.');
                  setDraft(undefined);
                  setTab('list');
                }}
              />
            </section>
          ) : (
            <section
              role="tabpanel"
              id="promo-panel-list"
              aria-labelledby="promo-tab-list"
              className="space-y-3"
              data-testid="promotion-list"
            >
              {saved && (
                <p role="status" className="rounded-md border border-ok/40 bg-ok-soft px-4 py-2 text-sm">
                  {saved}
                </p>
              )}
              {!items.length && (
                <p className="rounded-md border border-dashed border-line-strong px-4 py-8 text-center text-sm text-fg-muted">
                  No campaigns yet. Create one in the New campaign tab.
                </p>
              )}
              {items.map((p) => (
                <PromotionRow
                  key={p.id}
                  p={p}
                  send={send}
                  edit={() => {
                    setSaved('');
                    setDraft(p);
                    setTab('new');
                  }}
                />
              ))}
            </section>
          )}
        </div>
      )}
    </Resource>
  );
}

function PromotionRow({
  p,
  send,
  edit,
}: {
  p: Promotion;
  send: Send;
  edit: () => void;
}) {
  const [confirming, setConfirming] = useState(false);
  const action =
    p.state === 'PUBLISHED' ? 'pause' : p.state === 'PAUSED' ? 'resume' : 'publish';
  return (
    <article className="space-y-3 rounded-lg border border-line bg-surface p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <p className="font-semibold">
          {p.config.name} · {p.state}
        </p>
        <StatusBadge state={p.state} />
      </div>
      <p className="text-sm">
        {p.config.mode} ·{' '}
        <span className="font-mono tabular-nums">
          {p.config.kind === 'PERCENT'
            ? p.config.value / 100 + '%'
            : money(p.config.value)}
        </span>{' '}
        · {p.config.include.join(', ')}
      </p>
      <p className="text-sm text-fg-muted">
        <span className="font-mono tabular-nums">{bangkok(p.config.startsAt)}</span> –{' '}
        <span className="font-mono tabular-nums">{bangkok(p.config.endsAt)}</span> Bangkok
      </p>
      {p.config.mode === 'TIER' && p.state === 'DRAFT' && (
        <Resource<{ accounts: number; coupons: number; budget: number | null }>
          path={campaignPath + '/' + p.id + '/preview'}
          key={p.version}
        >
          {(v) => (
            <p className="rounded-md bg-surface-2 px-3 py-2 text-sm">
              First run estimate · {v.accounts} accounts · {v.coupons} coupons ·{' '}
              {v.budget === null ? 'Uncapped' : money(v.budget)}
            </p>
          )}
        </Resource>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {p.state === 'DRAFT' && (
          <Button size="sm" onClick={edit}>
            Edit draft
          </Button>
        )}
        {confirming ? (
          <>
            <span className="text-sm">
              <span className="capitalize">{action}</span> {p.config.name}?
            </span>
            <Button
              size="sm"
              variant={action === 'pause' ? 'danger' : 'primary'}
              onClick={() => {
                setConfirming(false);
                void send(campaignPath + '/' + p.id + '/' + action, {}, p.version);
              }}
            >
              Confirm {action}
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <Button
            size="sm"
            variant={action === 'publish' || action === 'resume' ? 'primary' : 'secondary'}
            className="capitalize"
            onClick={() => setConfirming(true)}
          >
            {action}
          </Button>
        )}
      </div>
    </article>
  );
}

export function CouponRunsAdmin() {
  return (
    <Resource<{
      items: {
        id: string;
        name: string;
        status: string;
        issued: number;
        cutoff: string;
        reason: string;
      }[];
    }> path="/api/admin/coupon-runs" revalidate>
      {({ items }, send, reload) => (
        <div className="space-y-3" data-testid="coupon-run-list">
          <div className="flex items-center justify-between gap-3">
            <p className="text-sm text-fg-muted">
              Each run issues personal coupons for one campaign. A failed run can be retried.
            </p>
            <Button size="sm" onClick={reload}>
              Refresh runs
            </Button>
          </div>
          {!items.length && (
            <p className="rounded-md border border-dashed border-line-strong px-4 py-8 text-center text-sm text-fg-muted">
              No coupon runs yet. Runs appear after a personal-coupon campaign is published.
            </p>
          )}
          {items.length > 0 && (
            <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
              {items.map((r) => (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                  <div className="min-w-0">
                    <p className="truncate font-semibold">{r.name}</p>
                    <p className="text-xs text-fg-muted">
                      Cutoff <span className="font-mono tabular-nums">{bangkok(r.cutoff)}</span> Bangkok ·{' '}
                      <span className="font-mono tabular-nums">{r.issued}</span> issued
                      {r.reason && <> · {r.reason}</>}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <StatusBadge state={r.status} />
                    {r.status === 'FAILED' && (
                      <Button
                        size="sm"
                        onClick={() => send('/api/admin/coupon-runs/' + r.id + '/retry', {})}
                      >
                        Retry
                      </Button>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Resource>
  );
}

export function CampaignEditor({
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
  const [startsAt, setStartsAt] = useState(bangkok(c?.startsAt));
  const [endsAt, setEndsAt] = useState(bangkok(c?.endsAt));
  const [dateError, setDateError] = useState<{ startsAt?: string; endsAt?: string }>({});
  const [include, setInclude] = useState<string[]>(c?.include ?? ['all']);
  const [exclude, setExclude] = useState<string[]>(c?.exclude ?? []);
  return (
    <form
      className="space-y-3 rounded-md border border-line p-4"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        const read = (k: string) => String(f.get(k) ?? '').trim();
        const selected = f.getAll('tiers');
        const kyc = f.getAll('kyc').map(Number);
        const data = {
          name: read('name'),
          mode,
          code: mode === 'CODE' ? read('code').toUpperCase() : undefined,
          startsAt: startsAt + '+07:00',
          endsAt: endsAt + '+07:00',
          kind: read('kind'),
          value: Number(read('value')),
          include,
          exclude,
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
        const problems = {
          startsAt: startsAt ? undefined : 'Choose a start date and time.',
          endsAt: !endsAt
            ? 'Choose an end date and time.'
            : startsAt && endsAt <= startsAt
              ? 'The end must be after the start.'
              : undefined,
        };
        setDateError(problems);
        if (problems.startsAt || problems.endsAt) return;
        if (!include.length) {
          setNotice('Choose at least one product, type or category to include.');
          return;
        }
        setNotice('');
        if (
          await send(
            campaignPath + (draft ? '/' + draft.id + '/edit' : ''),
            data,
            draft?.version,
          )
        ) {
          form.reset();
          setStartsAt('');
          setEndsAt('');
          setInclude(['all']);
          setExclude([]);
          change('AUTO');
          done();
        }
      }}
    >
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
        <DateTimePicker
          label="Start (Bangkok)"
          testId="campaign-start"
          value={startsAt}
          onChange={setStartsAt}
          error={dateError.startsAt}
        />
        <DateTimePicker
          label="End (Bangkok)"
          testId="campaign-end"
          value={endsAt}
          onChange={setEndsAt}
          error={dateError.endsAt}
        />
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
      <TargetPicker
        label="Include"
        testId="campaign-include"
        hint="Type to search. A line gets the discount if it matches any of these."
        value={include}
        onChange={setInclude}
      />
      <TargetPicker
        label="Exclude"
        testId="campaign-exclude"
        hint="A line that matches any of these never gets the discount, even if it is included above."
        value={exclude}
        onChange={setExclude}
      />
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
      {notice && <p role="alert" className="text-sm text-danger">{notice}</p>}
    </form>
  );
}
