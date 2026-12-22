'use client';
import { useState } from 'react';
import { Resource, type Send } from './Resource';
import { Button, StatusBadge, cx, money } from './ui';
import {type Promotion,type Config, campaignPath, bangkok} from './campaign';
import {CampaignEditor} from './CampaignEditor';
export {CampaignEditor};
export type {Config,Promotion};
// Back office screens (specs/18-back-office.md). Each export is one page under /admin. The BFF checks the role on
// every request; the layout only decides what to show.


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
