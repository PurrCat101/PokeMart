'use client';
import { useState } from 'react';
import { Resource } from '../Resource';
import { Button, StatusBadge } from '../ui';
import { type Claim, ClaimDetails } from './ClaimDetails';

export function Queue({
  admin = false,
  open: expanded = false,
  bare = false,
}: {
  admin?: boolean;
  open?: boolean;
  bare?: boolean;
}) {
  const [id, open] = useState('');
  const Wrapper = bare ? 'div' : 'details';
  return (
    <Wrapper {...(bare ? {} : { open: expanded })}>
      {!bare && (
        <summary className="cursor-pointer font-semibold">{admin ? 'Review claims' : 'My claims'}</summary>
      )}
      <Resource<{ items: Claim[] }> path={admin ? '/api/admin/claims' : '/api/me/claims'} revalidate>
        {({ items }, _, reload) => (
          <>
            {admin && (
              <div className="flex items-center justify-between gap-3">
                <p className="text-sm text-fg-muted">
                  Open a claim to review the customer&apos;s report, ask for more information or decide.
                </p>
                <Button size="sm" onClick={reload}>
                  Refresh list
                </Button>
              </div>
            )}
            {!items.length && (
              <p className="text-fg-muted" data-testid="claims-empty">
                No claims.
              </p>
            )}
            {items.length > 0 && (
              <ul className="divide-y divide-line rounded-lg border border-line bg-surface">
                {items.map((c) => (
                  <li key={c.claimId} className="px-4 py-3">
                    <button
                      type="button"
                      aria-expanded={id === c.claimId}
                      className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
                      onClick={() => open(id === c.claimId ? '' : c.claimId)}
                    >
                      <span className="min-w-0 truncate font-mono text-xs" title={c.purchaseId}>
                        {c.purchaseId}
                      </span>
                      <span className="flex items-center gap-2">
                        <StatusBadge state={c.status} />
                        <span aria-hidden="true" className="text-fg-muted">
                          {id === c.claimId ? '▴' : '▾'}
                        </span>
                      </span>
                    </button>
                    {id === c.claimId && (
                      <div className="mt-3 border-t border-line pt-3">
                        <ClaimDetails id={id} admin={admin} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </Resource>
    </Wrapper>
  );
}
