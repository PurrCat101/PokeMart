import { useEffect, useState } from 'react';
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

  useEffect(() => {
    if (!storageKey || isSubmitting) return;
    const id = pendingId || sessionStorage.getItem(storageKey);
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
        sessionStorage.removeItem(storageKey);
        void refreshAccount().catch(() => {});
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
  }, [storageKey, pendingId, isSubmitting, refreshAccount]);
  return { storageKey, current, pendingId, setTracking };
}
