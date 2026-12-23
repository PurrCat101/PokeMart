'use client';

import React from 'react';
import { Queue } from './claims/Queue';
import { Resource } from './Resource';
import { cx, money } from './ui';

type Profile = {
  tier: string;
  role: string;
  pointsBalance: number;
  nextEvaluationAt: string;
  projectedTier: string;
  progress: { orderCount: number; netSpend: number };
};

type PointEntry = { earnedPoints: number; sourceId: string };
type CouponItem = { code: string; name: string; endsAt: string; state: string };

const TIER_STYLE: Record<string, string> = {
  BRONZE: 'border-amber-700/40 bg-amber-50 text-amber-900',
  SILVER: 'border-zinc-400 bg-zinc-100 text-zinc-800',
  GOLD: 'border-yellow-600/50 bg-yellow-50 text-yellow-900',
};

function dateBangkok(value: string): string {
  return new Date(value).toLocaleDateString('en-GB', { timeZone: 'Asia/Bangkok' });
}

export function Section({
  title,
  hint,
  children,
  ...rest
}: { title: string; hint?: string; children: React.ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section className="rounded-lg border border-line bg-surface" {...rest}>
      <div className="border-b border-line px-5 py-3">
        <h2 className="text-sm font-semibold">{title}</h2>
        {hint && <p className="mt-0.5 text-xs text-fg-muted">{hint}</p>}
      </div>
      <div className="p-5 text-sm">{children}</div>
    </section>
  );
}

function Stat({ label, value, testId }: { label: string; value: string; testId: string }) {
  return (
    <div className="rounded-md border border-line bg-surface-2 px-4 py-3">
      <dt className="text-xs text-fg-muted">{label}</dt>
      <dd data-testid={testId} className="mt-1 font-mono text-lg font-semibold tabular-nums">
        {value}
      </dd>
    </div>
  );
}

export function MembershipSummary() {
  return (
    <Resource<Profile> path="/api/membership">
      {(p) => (
        <div data-testid="membership-summary" className="space-y-4">
          <div className="flex flex-wrap items-center gap-3">
            <span
              data-testid="membership-tier"
              className={cx(
                'rounded-md border px-2.5 py-1 text-xs font-bold tracking-wide',
                TIER_STYLE[p.tier] ?? 'border-line bg-surface-2 text-fg',
              )}
            >
              {p.tier}
            </span>
            <p className="text-fg-muted">
              <span
                data-testid="membership-points"
                className="font-mono text-2xl font-bold tabular-nums text-fg"
              >
                {p.pointsBalance.toLocaleString()}
              </span>{' '}
              points
            </p>
          </div>
          <dl className="grid gap-3 sm:grid-cols-2">
            <Stat
              label="Completed orders this half-year"
              value={String(p.progress.orderCount)}
              testId="membership-orders"
            />
            <Stat
              label="Eligible spend this half-year"
              value={money(p.progress.netSpend)}
              testId="membership-spend"
            />
          </dl>
          <p className="text-xs text-fg-muted">
            Projected tier on {dateBangkok(p.nextEvaluationAt)}:{' '}
            <span className="font-semibold text-fg">{p.projectedTier}</span>. Points reset every 1 January.
            <span className="sr-only">
              {' '}
              {p.progress.orderCount} completed orders · {money(p.progress.netSpend)} eligible this half-year
            </span>
          </p>
        </div>
      )}
    </Resource>
  );
}

export function PointsHistory() {
  return (
    <Resource<{ items: PointEntry[] }> path="/api/loyalty/transactions">
      {({ items }) =>
        items.length ? (
          <ul className="divide-y divide-line" data-testid="points-list">
            {items.map((e) => (
              <li key={e.sourceId} className="flex items-center justify-between gap-4 py-2">
                <span className="min-w-0 truncate font-mono text-xs text-fg-muted" title={e.sourceId}>
                  {e.sourceId}
                </span>
                <span className="shrink-0 font-mono font-semibold tabular-nums text-ok">
                  +{e.earnedPoints}
                </span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-fg-muted" data-testid="points-empty">
            No points this year. Points come from completed orders.
          </p>
        )
      }
    </Resource>
  );
}

export function CouponList() {
  return (
    <Resource<{ items: CouponItem[] }> path="/api/me/coupons">
      {({ items }) =>
        items.length ? (
          <ul className="space-y-2" data-testid="coupon-list">
            {items.map((c) => (
              <li key={c.code} className="rounded-md border border-line bg-surface-2 px-4 py-3">
                <div className="flex items-start justify-between gap-3">
                  <p className="font-medium">{c.name}</p>
                  <span className="shrink-0 rounded-md border border-line bg-surface px-2 py-0.5 text-xs font-medium">
                    {c.state}
                  </span>
                </div>
                <p className="mt-1 text-xs text-fg-muted">
                  Valid until{' '}
                  <span className="font-mono tabular-nums">{new Date(c.endsAt).toLocaleString()}</span>
                </p>
                <code className="mt-2 block break-all font-mono text-xs select-all">{c.code}</code>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-fg-muted" data-testid="coupons-empty">
            No coupons yet. Coupons from campaigns and your tier appear here.
          </p>
        )
      }
    </Resource>
  );
}

export function MemberDashboard() {
  return (
    <div className="space-y-6">
      <Section title="Membership" data-testid="account-membership">
        <MembershipSummary />
      </Section>
      <Section title="Recent points" hint="Points earned this year" data-testid="account-points">
        <PointsHistory />
      </Section>
      <Section title="My coupons" data-testid="account-coupons">
        <CouponList />
      </Section>
      <Section title="My claims" hint="Refund and replacement requests" data-testid="account-claims">
        <Queue bare />
      </Section>
    </div>
  );
}
