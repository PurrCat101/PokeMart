import { useCallback, useEffect, useRef, useState } from 'react';
import { readStored, removeStored } from '../../lib/safe-storage';
import { api, ApiError } from '../../lib/api';
export function useTopUpRecovery(
  signedInUserId: string,
  isSubmitting: boolean,
  refreshAccount: () => Promise<void>,
) {
  const storageKey = signedInUserId ? 'wallet:pending:' + signedInUserId : null;
  const [tracking, setTracking] = useState<{ key: string; id: string; message: string } | null>(null);
  const current = tracking?.key === storageKey ? tracking : null;
  const pendingId = current?.id;
  // Top-ups with a final answer. Their saved id may outlive them when the browser refuses to delete it.
  const settledIds = useRef(new Set<string>());
  const settle = useCallback((key: string, id: string) => {
    settledIds.current.add(id);
    removeStored('session', key);
  }, []);
  /** The saved id of a top-up that still has no final answer. `ok` is false when storage cannot be read. */
  const readPending = useCallback((key: string) => {
    const { ok, value } = readStored('session', key);
    return { ok, id: value && !settledIds.current.has(value) ? value : null };
  }, []);

  useEffect(() => {
    if (!storageKey || isSubmitting) return;
    const id = pendingId || readPending(storageKey).id;
    if (!id) return;
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    let checks = 0;
    let misses = 0;
    const check = async () => {
      let message = 'Checking your top-up. Please wait before paying again.';
      let terminal = false;
      try {
        const payment = await api.getTopUp(id);
        misses = 0;
        if (payment.status === 'COMPLETED' || payment.status === 'FAILED') {
          terminal = true;
          message =
            payment.status === 'COMPLETED'
              ? 'Top-up completed.'
              : 'Top-up failed. Your balance has not changed.';
        }
      } catch (error) {
        if (error instanceof ApiError && error.code === 'TOP_UP_NOT_FOUND' && ++misses >= 3) {
          terminal = true;
          message = 'No top-up was found. Check your balance before trying again.';
        }
      }
      if (disposed) return;
      if (terminal) {
        settle(storageKey, id);
        void refreshAccount();
      } else {
        timer = setTimeout(check, ++checks < 10 ? 3000 : 30000);
      }
      setTracking({ key: storageKey, id: terminal ? '' : id, message });
    };
    void check();
    return () => {
      disposed = true;
      clearTimeout(timer);
    };
  }, [storageKey, pendingId, isSubmitting, refreshAccount, readPending, settle]);
  return { storageKey, current, pendingId, setTracking, readPending, settle };
}
