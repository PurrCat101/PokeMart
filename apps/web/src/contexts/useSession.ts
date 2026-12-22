import { api, ApiError, clearToken, hasAccessToken, onSignedOutElsewhere, refreshSession } from '../lib/api';
import { useEffect, useState, useCallback, useRef } from 'react';
import type { AuthUser, KycStatus, WalletData } from '../types/api';
export function useSession() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  // Set when the saved sign-in could not be checked because the service was unavailable (not a 401).
  const [sessionError, setSessionError] = useState<{ reference?: string } | null>(null);
  const [wallet, setWallet] = useState<WalletData | null>(null);
  // null = unknown (signed out, or the KYC service is unavailable).
  const [kyc, setKyc] = useState<KycStatus | null>(null);
  const [staleFor, setStaleFor] = useState<string | null>(null);
  // The signed-in account right now, readable from a response that started under an earlier one.
  const userIdRef = useRef<string | null>(null);
  useEffect(() => {
    userIdRef.current = user?.userId ?? null;
  }, [user]);
  const refreshAccount = useCallback(async () => {
    const account = await api.getAccountInfo();
    if (account.user.userId !== userIdRef.current) return;
    setWallet(account.wallet);
    setKyc(account.kyc);
    setStaleFor(null);
  }, []);
  const userId = user?.userId ?? null;
  /** For use after a confirmed transaction: a failed re-read is shown as stale data, never as a failed payment. */
  const refreshAccountSafely = useCallback(async () => {
    try {
      await refreshAccount();
    } catch {
      setStaleFor(userId);
    }
  }, [refreshAccount, userId]);

  const syncSession = useCallback(async () => {
    try {
      // No access token in memory (fresh page load): try to restore the session from the refresh cookie first.
      if (!hasAccessToken() && !(await refreshSession())) {
        throw new ApiError(401, 'UNAUTHORIZED', 'Please sign in to continue.', undefined, [], false);
      }
      const account = await api.getAccountInfo();
      setUser(account.user);
      setWallet(account.wallet);
      setKyc(account.kyc);
      setSessionError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status !== 401 && hasAccessToken()) {
        // The service is unavailable, so we do not know whether the saved sign-in is still good.
        // Keep whatever we already show; do not pretend the user signed out.
        setSessionError({ reference: err.reference });
      } else {
        // 401 (expired or missing token), or nothing saved to check: signed out.
        if (err instanceof ApiError && err.status === 401) clearToken();
        setUser(null);
        setWallet(null);
        setKyc(null);
        setSessionError(null);
      }
    } finally {
      setSessionReady(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (active) void syncSession();
    });
    return () => {
      active = false;
    };
  }, [syncSession]);

  // Another tab signed out: drop the signed-in state here too.
  useEffect(
    () =>
      onSignedOutElsewhere(() => {
        setUser(null);
        setWallet(null);
        setKyc(null);
        setSessionError(null);
      }),
    [],
  );

  const login = async (credentials: { email: string; password: string }) => {
    const res = await api.login(credentials);
    setUser(res.user);
    const account = await api.getAccountInfo();
    setWallet(account.wallet);
    setKyc(account.kyc);
  };
  const handleLogout = () => {
    void api.logout();
    setUser(null);
    setWallet(null);
    setKyc(null);
  };

  return {
    user,
    sessionReady,
    sessionError,
    wallet,
    kyc,
    setKyc,
    refreshAccount,
    refreshAccountSafely,
    syncSession,
    staleFor,
    login,
    handleLogout,
  };
}
