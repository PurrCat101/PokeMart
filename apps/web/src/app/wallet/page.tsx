'use client';

import { Card, brandName } from './fields';
import { WalletHistory } from '../../components/WalletHistory';
import React, { useEffect, useRef, useState } from 'react';
import { useApp } from '../../contexts/AppContext';
import { api } from '../../lib/api';
import { Alert, Button, EmptyState, Skeleton, money } from '../../components/ui';
import { UserIcon, WalletIcon } from '../../components/icons';
import { AddCardDrawer } from '../../components/AddCardDrawer';
import type { PaymentMethod } from '../../types/api';
import { TopUp } from './TopUp';
export default function WalletRoute() {
  const { user, sessionReady, sessionUnavailable, openLogin } = useApp();
  if (!sessionReady) {
    return (
      <div
        data-testid="wallet-session-loading"
        role="status"
        aria-label="Loading wallet"
        className="space-y-4"
      >
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-48 w-full" />
      </div>
    );
  }

  // The app could not check the saved sign-in; the banner above says so. Do not claim the user is signed out.
  if (!user && sessionUnavailable) return null;

  if (!user) {
    return (
      <EmptyState
        data-testid="wallet-auth-required"
        icon={<UserIcon className="h-6 w-6" />}
        title="Sign in to see your wallet"
        description="Your balance and top-ups live in your trainer account."
        action={
          <Button variant="primary" onClick={openLogin} data-testid="wallet-sign-in">
            Sign in
          </Button>
        }
        className="mx-auto my-8 max-w-lg"
      />
    );
  }

  return <WalletContent key={user.userId} signedInUserId={user.userId} />;
}
function WalletContent({ signedInUserId }: { signedInUserId: string }) {
  const { wallet } = useApp();
  const [showBalance, setShowBalance] = useState(false);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [methodsLoading, setMethodsLoading] = useState(true);
  const [methodsError, setMethodsError] = useState<string | null>(null);
  const [methodsStale, setMethodsStale] = useState(false);
  const [addCardOpen, setAddCardOpen] = useState(false);
  // Only the newest list request may update the screen.
  const latestReload = useRef(0);
  // Loads the trainer's saved cards once the account is known.
  useEffect(() => {
    if (!signedInUserId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load the account's saved cards on mount; the fetch sets its own state
    setMethodsLoading(true);
    api
      .listPaymentMethods()
      .then((list) => {
        setMethods(list.items);
        setMethodsError(null);
      })
      .catch(() => setMethodsError('Could not load your saved cards. Refresh the page to try again.'))
      .finally(() => setMethodsLoading(false));
  }, [signedInUserId]);

  // Never rejects: a card that was added or removed stays so even when the list cannot be re-read.
  const reloadMethods = async () => {
    const request = ++latestReload.current;
    try {
      const list = await api.listPaymentMethods();
      if (request !== latestReload.current) return;
      setMethods(list.items);
      setMethodsError(null);
      setMethodsStale(false);
    } catch {
      if (request === latestReload.current) setMethodsStale(true);
    }
  };
  const deleteCard = async (id: string) => {
    try {
      await api.deletePaymentMethod(id);
    } catch {
      setMethodsError('Could not remove this card. Try again.');
      return;
    }
    setMethodsError(null);
    await reloadMethods();
  };
  return (
    <div data-testid="wallet-view" className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">Wallet</h1>

      <Card title="Balance" data-testid="wallet-card">
        <div className="flex items-center justify-between gap-4">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs text-fg-muted">
              <WalletIcon className="h-4 w-4 text-ok" />
              Available balance
            </p>
            <p data-testid="wallet-page-balance" className="mt-1 font-mono text-3xl font-bold tabular-nums">
              {showBalance ? (wallet ? money(wallet.balance) : '₽ ---') : '₽ ••••'}
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => setShowBalance((v) => !v)}
            data-testid="wallet-balance-toggle"
          >
            {showBalance ? 'Hide balance' : 'Show balance'}
          </Button>
        </div>
      </Card>

      <Card title="Saved cards" data-testid="payment-methods-card">
        {methodsLoading ? (
          <div role="status" aria-label="Loading saved cards">
            <Skeleton className="h-12 w-full" />
          </div>
        ) : (
          <div className="space-y-4">
            {methodsError && (
              <Alert tone="danger" title="Saved cards unavailable">
                {methodsError}
              </Alert>
            )}

            {methodsStale && (
              <Alert
                tone="warn"
                title="Saved cards may be out of date"
                data-testid="methods-stale-warning"
                action={
                  <Button onClick={() => void reloadMethods()} data-testid="methods-reload">
                    Reload cards
                  </Button>
                }
              >
                Your last change was saved, but we could not reload the list.
              </Alert>
            )}

            {methods.length === 0 ? (
              <p className="text-sm text-fg-muted" data-testid="payment-methods-empty">
                No saved cards. You can pay with a new card when you top up, and choose to save it.
              </p>
            ) : (
              <ul className="space-y-2" data-testid="payment-methods-list">
                {methods.map((method) => (
                  <li
                    key={method.id}
                    data-testid={`saved-card-${method.id}`}
                    className="flex items-center justify-between gap-3 rounded-md border border-line bg-surface-2 px-4 py-3"
                  >
                    <span className="flex items-center gap-3">
                      <span className="font-medium">{brandName(method.brand)}</span>
                      <span className="font-mono tabular-nums text-fg-muted">•••• {method.last4}</span>
                      <span className="font-mono text-xs tabular-nums text-fg-subtle">
                        exp {String(method.expMonth).padStart(2, '0')}/{String(method.expYear).slice(-2)}
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={() => void deleteCard(method.id)}
                      data-testid={`delete-card-${method.id}`}
                      className="text-sm font-medium text-danger underline-offset-4 hover:underline"
                    >
                      Remove
                    </button>
                  </li>
                ))}
              </ul>
            )}

            <Button variant="secondary" onClick={() => setAddCardOpen(true)} data-testid="add-card-page">
              Add card
            </Button>
          </div>
        )}
      </Card>

      <TopUp methods={methods} signedInUserId={signedInUserId} reloadMethods={reloadMethods} />
      <Card title="Transactions" data-testid="wallet-history">
        <WalletHistory key={signedInUserId + '-' + wallet?.balance} hidden={!showBalance} />
      </Card>

      {addCardOpen && (
        <AddCardDrawer
          onClose={() => setAddCardOpen(false)}
          onSaved={async () => {
            setAddCardOpen(false);
            await reloadMethods();
          }}
        />
      )}
    </div>
  );
}
