'use client';
import { useState, useEffect, type ReactNode } from 'react';
import { request } from '../lib/api';
import { Skeleton } from './ui';

// Shared by the claim, receipt, membership and back-office screens: load one API resource and send commands against it.
export const field = 'block w-full rounded-md border border-line bg-surface px-3 py-2 text-sm';
export type Send = (action: string, data: object, version?: number) => Promise<boolean>;
export function Resource<T>({
  path,
  children,
  refresh,
  revalidate = false,
}: {
  path: string;
  children: (data: T, send: Send, reload: () => void) => ReactNode;
  refresh?: () => void;
  /** Fetch again when the user returns to this tab, so status changes made elsewhere show up without a manual refresh. */
  revalidate?: boolean;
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
  useEffect(() => {
    if (!revalidate) return;
    const onVisible = () => {
      if (document.visibilityState === 'visible') bump((n) => n + 1);
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
    };
  }, [revalidate]);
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
      {data ? children(data, send, reload) : !error && <Skeleton className="h-12 w-full" />}
    </fieldset>
  );
}
