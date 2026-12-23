'use client';

import { CheckoutStorageError, PurchaseAttempts } from '../lib/purchase-attempts';
import { browserStorage } from '../lib/safe-storage';
import { useApp } from '../contexts/AppContext';
import { request } from '../lib/api';
import React, { useEffect, useState } from 'react';
import { SpriteImage } from './SpriteImage';
import { CartItem, CheckoutFailure, CheckoutReceipt, WalletData, KycStatus } from '../types/api';
import { BackpackIcon, PokeballIcon } from './icons';
import { ErrorReference } from './ErrorReference';
import { Alert, Button, ModalHeader, money, titleCase } from './ui';
import {
  kycIssue,
  lineKey,
  lineName,
  lineRequiredKyc,
  lineSprite,
  lineTotal,
  lineUnitPrice,
  verificationName,
} from '../lib/cart';

// The review and pay step of Your Cart. It renders inside the cart drawer (not in a popup), so it uses the same rows,
// summary and footer as the cart itself.

interface CheckoutReviewProps {
  lines: CartItem[];
  wallet: WalletData | null;
  kyc: KycStatus | null;
  onBack: () => void;
  onDone: () => void;
  onBusyChange: (busy: boolean) => void;
  onExecuteCheckout: (
    lines: CartItem[],
    onProgress: (current: number, total: number, itemName: string) => void,
    quote?: { quoteId: string; couponCode?: string },
  ) => Promise<{ completed: CheckoutReceipt[]; errors: CheckoutFailure[] }>;
}

export function CheckoutReview({
  lines,
  wallet,
  kyc,
  onBack,
  onDone,
  onBusyChange,
  onExecuteCheckout,
}: CheckoutReviewProps) {
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState<{ current: number; total: number; name: string } | null>(null);
  const [completed, setCompleted] = useState<CheckoutReceipt[]>([]);
  const [failures, setFailures] = useState<CheckoutFailure[]>([]);
  const [isFinished, setIsFinished] = useState(false);
  const [finishedAt, setFinishedAt] = useState<Date | null>(null);

  // The drawer must not close while an order is being processed.
  useEffect(() => {
    onBusyChange(isProcessing);
  }, [isProcessing, onBusyChange]);

  const totalUnits = lines.reduce((acc, line) => acc + line.quantity, 0);
  const { user } = useApp();
  let pending = null;
  // Set when we cannot tell whether an earlier order is still unresolved. Paying stays off until it is cleared.
  let storageProblem: CheckoutStorageError | null = null;
  try {
    if (user) pending = new PurchaseAttempts(browserStorage('local')).pending(user.userId, lines);
  } catch (error) {
    storageProblem = error instanceof CheckoutStorageError ? error : new CheckoutStorageError('unreadable');
  }
  const [, setStorageCheck] = useState(0);
  const recheckStorage = () => setStorageCheck((n) => n + 1);
  const discardDamagedOrder = () => {
    try {
      if (user) new PurchaseAttempts(browserStorage('local')).discard(user.userId, lines);
    } catch {
      /* the warning stays while the record cannot be removed */
    }
    recheckStorage();
  };
  const [code, setCode] = useState(pending?.quote?.couponCode ?? '');
  const [attempt, refresh] = useState(0);
  const [quote, setQuote] = useState<{
    quoteId: string;
    summary: { discountTotal: number; netTotal: number; name: string };
  }>();
  const [problem, setProblem] = useState('');
  const [quoteError, setQuoteError] = useState<{ code?: string; message: string }>();
  const basket = JSON.stringify(
    lines.map((l) => ({
      ...(l.kind === 'pokemon' ? { pokemonId: l.item.pokemon.id } : { itemId: l.item.id }),
      quantity: l.quantity,
    })),
  );
  const couponCode = code.trim().toUpperCase() || undefined;
  useEffect(() => {
    let active = true;
    const timer = setTimeout(() => {
      request<NonNullable<typeof quote>>('/api/checkout-quotes', {
        method: 'POST',
        body: JSON.stringify({ lines: JSON.parse(basket), couponCode }),
      })
        .then((q) => {
          if (active) {
            setQuote(q);
            setQuoteError(undefined);
            setProblem('');
          }
        })
        .catch((e) => {
          if (active) {
            setQuote(undefined);
            setQuoteError(e);
            setProblem(e.message || 'Could not check price');
          }
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [basket, couponCode, attempt]);
  const totalCost = quote?.summary.netTotal ?? lines.reduce((acc, line) => acc + lineTotal(line), 0);
  const currentBalance = wallet ? wallet.balance : 0;
  const remainingBalance = currentBalance - totalCost;
  const blockedLines = lines.filter((line) => kycIssue(line, kyc) === 'blocked');
  const isPendingReview = kyc?.status === 'PENDING_REVIEW';
  const stockChanged = quoteError?.code === 'INSUFFICIENT_STOCK';
  const cannotPay =
    (!quote && !stockChanged) || remainingBalance < 0 || blockedLines.length > 0 || isPendingReview;

  const handleStartCheckout = async () => {
    setIsProcessing(true);
    setFailures([]);
    setCompleted([]);

    const result = await onExecuteCheckout(
      lines,
      (current, total, name) => setProgress({ current, total, name }),
      quote ? { quoteId: quote.quoteId, couponCode } : undefined,
    );

    setIsProcessing(false);
    setProgress(null);
    setCompleted(result.completed);
    setFailures(result.errors);
    setFinishedAt(new Date());
    setIsFinished(true);
  };

  return (
    <>
      <ModalHeader
        id="checkout-title"
        icon={<PokeballIcon className="h-5 w-5" />}
        title={isFinished ? 'Thank you for your order' : 'Review and pay'}
        subtitle={isFinished ? undefined : 'Payment is taken from your trainer wallet.'}
        onClose={isProcessing ? undefined : isFinished ? onDone : onBack}
        closeTestId="checkout-header-close"
        hideClose={isProcessing}
      />

      <div className="flex-1 space-y-4 overflow-y-auto p-5">
        {isProcessing ? (
          <div data-testid="checkout-progress" role="status" className="py-10 text-center">
            <div className="mx-auto flex h-12 w-12 animate-spin items-center justify-center rounded-full bg-brand-soft text-brand-text motion-reduce:animate-none">
              <PokeballIcon className="h-6 w-6" />
            </div>
            <h3 className="mt-4 font-semibold">Processing your order…</h3>
            {progress && (
              <p className="mt-1 text-sm text-fg-muted">
                <span className="font-mono tabular-nums">
                  {progress.current} of {progress.total}
                </span>
                : <span className="capitalize">{progress.name}</span>
              </p>
            )}
            <p className="mt-3 text-xs text-fg-subtle">Please keep this window open.</p>
          </div>
        ) : isFinished ? (
          <>
            {completed.length > 0 && (
              <section data-testid="checkout-success" className="space-y-3">
                <p className="text-sm text-fg-muted">
                  {completed.length} {completed.length === 1 ? 'order' : 'orders'} placed
                  {finishedAt && (
                    <>
                      {' '}
                      at <span className="font-mono tabular-nums">{finishedAt.toLocaleString()}</span>
                    </>
                  )}
                  {completed.some((r) => r.kind === 'pokemon')
                    ? '. Your Pokémon are on their way to your inventory.'
                    : '.'}
                </p>
                <ul className="max-h-56 space-y-2 overflow-y-auto">
                  {completed.map((tx) => (
                    <li
                      key={tx.purchaseId}
                      data-testid={`checkout-purchase-${tx.purchaseId}`}
                      className="rounded-lg border border-line bg-surface-2 p-3"
                    >
                      <div className="flex justify-between gap-3 text-sm font-semibold">
                        <span className="capitalize">
                          {tx.name} × <span className="font-mono tabular-nums">{tx.quantity}</span>
                        </span>
                        <span className="font-mono tabular-nums">{money(tx.totalPrice)}</span>
                      </div>
                      <p className="mt-1 select-all break-all font-mono text-xs text-fg-subtle">
                        Order no. {tx.purchaseId}
                      </p>
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {failures.length > 0 && (
              <Alert
                tone="danger"
                title={
                  completed.length === 0 ? 'Your order was not placed' : 'Some items could not be purchased'
                }
                data-testid="checkout-errors"
              >
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {failures.map((err) => (
                    <li key={err.key}>
                      <span className="font-medium capitalize text-fg">{err.name}</span>:{' '}
                      {err.uncertain ? 'We could not confirm this order.' : err.error}
                      {err.reference && (
                        <ErrorReference value={err.reference} data-testid="checkout-error-reference" />
                      )}
                    </li>
                  ))}
                </ul>
                {failures.some((f) => f.uncertain) ? (
                  <p className="mt-2 text-xs" data-testid="checkout-uncertain-note">
                    Check My orders before paying again, because the order may have gone through. The whole
                    cart is bought together, so it either all went through or none did.
                  </p>
                ) : (
                  <p className="mt-2 text-xs">
                    {completed.length === 0
                      ? 'Nothing was charged and every item is still in your cart, so you can try again.'
                      : 'Items that failed are still in your cart so you can try again.'}
                  </p>
                )}
              </Alert>
            )}
          </>
        ) : (
          <>
            <ul className="space-y-3">
              {lines.map((line) => {
                const sprite = lineSprite(line);
                const KindIcon = line.kind === 'pokemon' ? PokeballIcon : BackpackIcon;
                const required = lineRequiredKyc(line);
                return (
                  <li key={lineKey(line)} className="flex gap-3 rounded-lg border border-line bg-surface p-3">
                    <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-md bg-surface-2">
                      {sprite ? (
                        <SpriteImage src={sprite} size={56} className="h-full w-full" />
                      ) : (
                        <KindIcon className="h-6 w-6 text-fg-subtle" />
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold capitalize">
                        {line.kind === 'item' ? titleCase(line.item.name) : lineName(line)}
                      </p>
                      <p className="font-mono text-xs tabular-nums text-fg-subtle">
                        {money(lineUnitPrice(line))} × {line.quantity}
                        {required > 0 && (
                          <span className="font-sans"> · needs {verificationName(required)}</span>
                        )}
                      </p>
                    </div>
                    <p className="font-mono text-sm font-semibold tabular-nums">{money(lineTotal(line))}</p>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </div>

      {!isProcessing && (
        <div className="space-y-4 border-t border-line bg-surface-2 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
          {!isFinished && (
            <>
              {storageProblem && (
                <Alert
                  tone="warn"
                  title="Check My orders before buying again"
                  data-testid="checkout-storage-warning"
                  action={
                    storageProblem.reason === 'corrupt' ? (
                      <Button onClick={discardDamagedOrder} data-testid="checkout-discard-saved">
                        I checked My orders, clear the record
                      </Button>
                    ) : (
                      <Button onClick={recheckStorage} data-testid="checkout-storage-retry">
                        Try again
                      </Button>
                    )
                  }
                >
                  {storageProblem.message}
                </Alert>
              )}
              {pending && (
                <p role="status">Check the previous order and retry its original price quote if needed.</p>
              )}
              <label className="block text-sm">
                Coupon code
                <input
                  className="mt-1 w-full rounded-md border border-line bg-surface px-3 py-2"
                  value={code}
                  maxLength={40}
                  disabled={!!pending}
                  onChange={(e) => {
                    setQuote(undefined);
                    setProblem('');
                    setCode(e.target.value.toUpperCase().trim());
                  }}
                />
              </label>
              {problem ? (
                <p role="alert" className="text-sm">
                  {problem}{' '}
                  <button className="underline" onClick={() => refresh((n) => n + 1)}>
                    Retry quote
                  </button>
                </p>
              ) : !quote ? (
                <p role="status">Checking price…</p>
              ) : (
                quote.summary.discountTotal > 0 && (
                  <p className="text-sm font-semibold">
                    {quote.summary.name} · Save {money(quote.summary.discountTotal)}
                  </p>
                )
              )}
              <dl className="space-y-1.5 text-sm">
                <div className="flex justify-between">
                  <dt className="text-fg-muted">Wallet balance</dt>
                  <dd className="font-mono tabular-nums">{wallet ? money(currentBalance) : '₽ ---'}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-fg-muted">Order total ({totalUnits} units)</dt>
                  <dd className="font-mono tabular-nums">− {money(totalCost)}</dd>
                </div>
                <div className="flex justify-between border-t border-line pt-2 font-semibold">
                  <dt>Balance after payment</dt>
                  <dd
                    className={`font-mono tabular-nums ${remainingBalance < 0 ? 'text-danger' : 'text-ok'}`}
                  >
                    {wallet ? money(remainingBalance) : '₽ ---'}
                  </dd>
                </div>
              </dl>

              {remainingBalance < 0 && (
                <Alert tone="danger" title="Not enough balance">
                  Go back to your cart and remove an item to continue.
                </Alert>
              )}
              {isPendingReview && (
                <Alert tone="info" title="Verification under review" data-testid="checkout-kyc-pending">
                  Purchases are paused until your account is approved.
                </Alert>
              )}
              {!isPendingReview && blockedLines.length > 0 && (
                <Alert tone="danger" title="More verification needed" data-testid="checkout-kyc-warning">
                  {blockedLines.map(lineName).join(', ')} needs more verification than your account has.
                </Alert>
              )}
            </>
          )}
          {isFinished ? (
            <Button variant="primary" onClick={onDone} data-testid="checkout-close" className="w-full">
              Done
            </Button>
          ) : (
            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button variant="secondary" onClick={onBack} data-testid="checkout-back" className="sm:flex-1">
                Back to cart
              </Button>
              <Button
                variant="primary"
                onClick={handleStartCheckout}
                disabled={isProcessing || !!storageProblem || (!pending && cannotPay)}
                data-testid="checkout-confirm"
                className="sm:flex-1"
              >
                {pending ? (
                  'Check and retry original order'
                ) : (
                  <>
                    Pay <span className="font-mono tabular-nums">{money(totalCost)}</span>
                  </>
                )}
              </Button>
            </div>
          )}
        </div>
      )}
    </>
  );
}
