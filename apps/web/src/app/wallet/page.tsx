"use client";

import { WalletHistory } from "../../components/WalletHistory";
import React, { useEffect, useState } from "react";
import { useApp } from "../../contexts/AppContext";
import { ApiError, api } from "../../lib/api";
import { Alert, Button, EmptyState, Modal, ModalHeader, Skeleton, cx, money } from "../../components/ui";
import { UserIcon, WalletIcon } from "../../components/icons";
import { AddCardDrawer, cardErrorMessage } from "../../components/AddCardDrawer";
import { CardFields, type CardErrors, type CardForm, cardDigits, cardPayload, validateCard } from "../../components/CardFields";
import type { PaymentMethod } from "../../types/api";

const MIN_AMOUNT = 1;
const MAX_AMOUNT = 10000;
const PRESETS = [100, 500, 1000];
/** The one-time code the lab accepts. A real bank sends a random code to the cardholder's phone instead. */
const LAB_OTP = "123456";
const NEW_CARD = "new";
const EMPTY_CARD: CardForm = { number: "", expiry: "", cvc: "" };

type Result = { tone: "danger" | "warn"; title: string; message: string };
type Step = "amount" | "otp" | "done";

function brandName(brand: string): string {
  return brand.charAt(0).toUpperCase() + brand.slice(1);
}

function cardLabel(method: PaymentMethod): string {
  return `${brandName(method.brand)} •••• ${method.last4}`;
}

function Card({ title, children, id, ...rest }: { title: string; children: React.ReactNode; id?: string } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section id={id} className="scroll-mt-24 rounded-lg border border-line bg-surface" {...rest}>
      <h2 className="border-b border-line px-5 py-3 text-sm font-semibold">{title}</h2>
      <div className="p-5">{children}</div>
    </section>
  );
}

function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-xs text-fg-muted">{label}</span>
      <div className="mt-1">{children}</div>
      {error && <span className="mt-1 block text-xs text-danger">{error}</span>}
    </label>
  );
}

const inputClass = (invalid: boolean) =>
  cx(
    "block w-full rounded-md border bg-surface px-3 py-2 font-mono text-base tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-brand",
    invalid ? "border-danger" : "border-line",
  );

export default function WalletRoute() {
  const { user, wallet, sessionReady, sessionUnavailable, openLogin, refreshAccount } = useApp();
  const [showBalance, setShowBalance] = useState(false);
  const [methods, setMethods] = useState<PaymentMethod[]>([]);
  const [methodsLoading, setMethodsLoading] = useState(true);
  const [methodsError, setMethodsError] = useState<string | null>(null);
  const [addCardOpen, setAddCardOpen] = useState(false);
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [step, setStep] = useState<Step>("amount");
  const [amountText, setAmountText] = useState("100");
  // null means "not chosen yet": the first saved card, or a new card when there are none.
  const [paidWith, setPaidWith] = useState<string | null>(null);
  const [newCard, setNewCard] = useState<CardForm>(EMPTY_CARD);
  const [newCardTouched, setNewCardTouched] = useState(false);
  const [saveNewCard, setSaveNewCard] = useState(false);
  const [otp, setOtp] = useState("");
  const [otpError, setOtpError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [completed, setCompleted] = useState<{ amount: number; card: string } | null>(null);

  const signedInUserId = user?.userId ?? null;
  const storageKey = signedInUserId ? "wallet:pending:" + signedInUserId : null;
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
      let message = "Checking your top-up. Please wait before paying again.";
      let terminal = false;
      try {
        const payment = await api.getTopUp(id);
        misses = 0;
        if (payment.status === "COMPLETED" || payment.status === "FAILED") {
          terminal = true;
          message = payment.status === "COMPLETED" ? "Top-up completed." : "Top-up failed. Your balance has not changed.";
        }
      } catch (error) {
        if (error instanceof ApiError && error.code === "TOP_UP_NOT_FOUND" && ++misses >= 3) {
          terminal = true;
          message = "No top-up was found. Check your balance before trying again.";
        }
      }
      if (disposed) return;
      if (terminal) {
        sessionStorage.removeItem(storageKey);
        void refreshAccount().catch(() => {});
      } else {
        timer = setTimeout(check, ++checks < 10 ? 3000 : 30000);
      }
      setTracking({ key: storageKey, id: terminal ? "" : id, message });
    };
    void check();
    return () => { disposed = true; clearTimeout(timer); };
  }, [storageKey, pendingId, isSubmitting, refreshAccount]);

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
      .catch(() => setMethodsError("Could not load your saved cards. Refresh the page to try again."))
      .finally(() => setMethodsLoading(false));
  }, [signedInUserId]);

  if (!sessionReady) {
    return (
      <div data-testid="wallet-session-loading" role="status" aria-label="Loading wallet" className="space-y-4">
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

  const amount = Number(amountText);
  const isValidAmount = /^\d+$/.test(amountText) && Number.isInteger(amount) && amount >= MIN_AMOUNT && amount <= MAX_AMOUNT;
  const effectiveId =
    paidWith === NEW_CARD || (paidWith !== null && methods.some((m) => m.id === paidWith)) ? (paidWith as string) : (methods[0]?.id ?? NEW_CARD);
  const isNewCard = effectiveId === NEW_CARD;
  const selectedMethod = methods.find((m) => m.id === effectiveId) ?? null;
  const newErrors: CardErrors = validateCard(newCard);
  const sourceLabel = isNewCard
    ? `new card •••• ${cardDigits(newCard).slice(-4) || "----"}`
    : selectedMethod
      ? cardLabel(selectedMethod)
      : "";

  const reloadMethods = async () => {
    const list = await api.listPaymentMethods();
    setMethods(list.items);
    setMethodsError(null);
    return list.items;
  };

  const openTopUp = () => {
    if (!storageKey || sessionStorage.getItem(storageKey)) return;
    setTracking(null);
    setResult(null);
    setCompleted(null);
    setStep("amount");
    setTopUpOpen(true);
  };

  const closeTopUp = () => {
    setTopUpOpen(false);
    setStep("amount");
    setOtp("");
    setOtpError(null);
    setResult(null);
    setCompleted(null);
  };

  const deleteCard = async (id: string) => {
    try {
      await api.deletePaymentMethod(id);
      await reloadMethods();
      if (paidWith === id) setPaidWith(null);
    } catch {
      setMethodsError("Could not remove this card. Try again.");
    }
  };

  const continueFromAmount = () => {
    if (isNewCard) {
      setNewCardTouched(true);
      if (Object.keys(newErrors).length > 0) return;
    }
    setResult(null);
    setStep("otp");
  };

  const submitTopUp = async () => {
    if (isSubmitting || !storageKey || pendingId) return;
    setIsSubmitting(true);
    setResult(null);
    // Persist only the reference so a reload can resume the status check.
    const topUpId = crypto.randomUUID();
    sessionStorage.setItem(storageKey, topUpId);
    const track = () => {
      setTopUpOpen(false);
      setTracking({ key: storageKey, id: topUpId, message: "Checking your top-up. Please wait before paying again." });
    };
    const label = sourceLabel;
    const source = isNewCard ? { card: { ...cardPayload(newCard), save: saveNewCard } } : { paymentMethodId: effectiveId };
    try {
      const topUp = await api.createTopUp(topUpId, amount, source);
      if (topUp.status === "COMPLETED") {
        sessionStorage.removeItem(storageKey);
        setCompleted({ amount, card: label });
        setStep("done");
        setNewCard(EMPTY_CARD);
        setNewCardTouched(false);
        setSaveNewCard(false);
        setPaidWith(null);
      } else {
        setStep("amount");
        track();
      }
      setOtp("");
    } catch (err) {
      // Declines and failures are reported in the drawer, after the code step, so the trainer can change the card there.
      setStep("amount");
      setOtp("");
      if (!(err instanceof ApiError) || err.status === 0 || err.status >= 500 || err.code === "TOP_UP_DUPLICATE") {
        track();
        return;
      }
      sessionStorage.removeItem(storageKey);
      if (err.code === "PAYMENT_FAILED") {
        setResult({ tone: "danger", title: "Payment declined", message: "The payment provider declined this top-up. Your balance has not changed. Try another card." });
      } else if (err instanceof ApiError && err.code === "PAYMENT_METHOD_NOT_FOUND") {
        setResult({ tone: "warn", title: "That card is no longer saved", message: "Choose a card from the list." });
        setPaidWith(null);
      } else if (err instanceof ApiError && err.code === "PAYMENT_METHOD_REQUIRED") {
        setResult({ tone: "warn", title: "Choose a card", message: "Enter a card to pay." });
      } else {
        setResult({ tone: "danger", title: isNewCard ? "Card not accepted" : "Top-up failed", message: cardErrorMessage(err) });
      }
    } finally {
      if (isNewCard && saveNewCard) {
        try {
          await reloadMethods();
        } catch {
          // The list refreshes on the next visit.
        }
      }
      try {
        await refreshAccount();
      } catch {
        // The next sync picks the balance up. Keep the result the user already sees.
      }
      setIsSubmitting(false);
    }
  };

  const verifyCode = () => {
    if (otp !== LAB_OTP) {
      setOtpError("The code is incorrect. Try again.");
      return;
    }
    setOtpError(null);
    void submitTopUp();
  };

  const resultAlert = result && (
    <Alert tone={result.tone} title={result.title} data-testid="topup-result">
      {result.message}
    </Alert>
  );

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
              {showBalance ? (wallet ? money(wallet.balance) : "₽ ---") : "₽ ••••"}
            </p>
          </div>
          <Button variant="secondary" size="sm" onClick={() => setShowBalance((v) => !v)} data-testid="wallet-balance-toggle">
            {showBalance ? "Hide balance" : "Show balance"}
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
            {methodsError && <Alert tone="danger" title="Saved cards unavailable">{methodsError}</Alert>}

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
                        exp {String(method.expMonth).padStart(2, "0")}/{String(method.expYear).slice(-2)}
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

      <Card title="Top up" id="top-up" data-testid="topup-card">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-fg-muted">Add money to your wallet. Pay with a saved card or a new one.</p>
          {current && <p role="status" data-testid="topup-status">{current.message}</p>}
          <Button variant="primary" disabled={!!pendingId || isSubmitting} onClick={openTopUp} data-testid="topup-open" className="sm:shrink-0">
            Top up
          </Button>
        </div>
      </Card>

      <Card title="Transactions" data-testid="wallet-history">
        <WalletHistory key={user.userId + "-" + wallet?.balance} hidden={!showBalance} />
      </Card>

      {topUpOpen && (
        <Modal variant="drawer" onClose={closeTopUp} labelledBy="topup-title" testId="topup-drawer" dismissible={!isSubmitting}>
          <ModalHeader
            id="topup-title"
            icon={<WalletIcon className="h-5 w-5" />}
            title={step === "amount" ? "Top up" : step === "otp" ? "Verification" : "Thank you"}
            subtitle={step === "amount" ? "Money goes to your trainer wallet" : undefined}
            onClose={closeTopUp}
            closeTestId="topup-close"
            hideClose={isSubmitting}
          />

          {step === "amount" && (
            <>
              <div className="flex-1 space-y-5 overflow-y-auto p-5">
                {resultAlert}

                <div>
                  <p className="text-xs text-fg-muted">Amount</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {PRESETS.map((preset) => (
                      <Button
                        key={preset}
                        variant={amountText === String(preset) ? "primary" : "secondary"}
                        size="sm"
                        onClick={() => setAmountText(String(preset))}
                        data-testid={`topup-preset-${preset}`}
                      >
                        <span className="font-mono tabular-nums">{money(preset)}</span>
                      </Button>
                    ))}
                  </div>
                </div>

                <Field label={`Or enter an amount (${MIN_AMOUNT.toLocaleString()} – ${MAX_AMOUNT.toLocaleString()})`} error={amountText.length > 0 && !isValidAmount ? `Enter a whole amount from ${MIN_AMOUNT} to ${MAX_AMOUNT.toLocaleString()}.` : undefined}>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={amountText}
                    onChange={(event) => setAmountText(event.target.value.replace(/[^\d]/g, "").slice(0, 5))}
                    data-testid="topup-amount"
                    aria-invalid={amountText.length > 0 && !isValidAmount}
                    className={inputClass(amountText.length > 0 && !isValidAmount)}
                  />
                </Field>

                <div className="space-y-3">
                  <p className="text-xs text-fg-muted">Paid with</p>
                  <select
                    value={effectiveId}
                    onChange={(event) => {
                      setPaidWith(event.target.value);
                      setNewCardTouched(false);
                    }}
                    data-testid="paid-with-select"
                    aria-label="Paid with"
                    className="block min-h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-base text-fg outline-none focus-visible:ring-2 focus-visible:ring-brand"
                  >
                    {methods.map((method) => (
                      <option key={method.id} value={method.id} data-testid={`payment-method-${method.id}`}>
                        {cardLabel(method)} · exp {String(method.expMonth).padStart(2, "0")}/{String(method.expYear).slice(-2)}
                      </option>
                    ))}
                    <option value={NEW_CARD} data-testid="paid-with-new">
                      Use a new card
                    </option>
                  </select>

                  {isNewCard && (
                    <div className="space-y-4 rounded-md border border-line bg-surface-2 p-4">
                      <CardFields card={newCard} onChange={setNewCard} errors={newErrors} touched={newCardTouched} />
                      <label className="flex cursor-pointer items-start gap-3 text-sm">
                        <input
                          type="checkbox"
                          checked={saveNewCard}
                          onChange={(event) => setSaveNewCard(event.target.checked)}
                          data-testid="save-card-checkbox"
                          className="mt-0.5 h-4 w-4 shrink-0"
                        />
                        <span>
                          Save this card for next time
                          <span className="mt-0.5 block text-xs text-fg-muted">Off means it is used for this top-up only.</span>
                        </span>
                      </label>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-4 border-t border-line bg-surface-2 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                <dl className="space-y-1.5 text-sm">
                  <div className="flex justify-between">
                    <dt className="text-fg-muted">Top-up amount</dt>
                    <dd className="font-mono tabular-nums">{isValidAmount ? money(amount) : "—"}</dd>
                  </div>
                </dl>
                <Button variant="primary" onClick={continueFromAmount} disabled={!isValidAmount || isSubmitting} data-testid="topup-continue" className="w-full">
                  Continue <span className="font-mono tabular-nums">{isValidAmount ? money(amount) : ""}</span>
                </Button>
              </div>
            </>
          )}

          {step === "otp" && (
            <>
              <form id="topup-otp-form" className="flex-1 space-y-6 overflow-y-auto p-5" onSubmit={(event) => { event.preventDefault(); verifyCode(); }}>
                <div>
                  <h3 className="text-lg font-semibold">Enter the code</h3>
                  <p className="mt-1 text-sm text-fg-muted">
                    We sent a 6-digit code to confirm {money(amount)} on your {sourceLabel}.
                  </p>
                </div>

                <div className="relative mx-auto grid w-fit grid-cols-6 gap-2">
                  {Array.from({ length: 6 }).map((_, index) => (
                    <span
                      key={index}
                      className={cx(
                        "flex h-14 w-11 items-center justify-center rounded-md border font-mono text-2xl tabular-nums",
                        otpError ? "border-danger" : index === otp.length ? "border-brand" : "border-line-strong",
                      )}
                    >
                      {otp[index] ?? ""}
                    </span>
                  ))}
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    autoFocus
                    value={otp}
                    onChange={(event) => {
                      setOtpError(null);
                      setOtp(event.target.value.replace(/\D/g, "").slice(0, 6));
                    }}
                    data-testid="otp-input"
                    aria-label="One-time code"
                    aria-invalid={!!otpError}
                    className="absolute inset-0 h-full w-full cursor-text opacity-0"
                  />
                </div>
                {otpError && <p className="text-center text-sm text-danger">{otpError}</p>}
              </form>

              <div className="space-y-3 border-t border-line bg-surface-2 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                <Button type="submit" form="topup-otp-form" variant="primary" disabled={otp.length !== 6 || isSubmitting} data-testid="otp-submit" className="w-full">
                  {isSubmitting ? "Processing…" : "Verify"}
                </Button>
                <Button variant="secondary" onClick={() => setStep("amount")} disabled={isSubmitting} data-testid="otp-back" className="w-full">
                  Back
                </Button>
              </div>
            </>
          )}

          {step === "done" && completed && (
            <>
              <div className="flex-1 space-y-4 overflow-y-auto p-5" data-testid="topup-result">
                <Alert tone="ok" title="Thank you for topping up">
                  {money(completed.amount)} was added to your wallet with your {completed.card}. Thanks for using PokéMart.
                </Alert>
              </div>
              <div className="border-t border-line bg-surface-2 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
                <Button variant="primary" onClick={closeTopUp} data-testid="topup-done" className="w-full">
                  Done
                </Button>
              </div>
            </>
          )}
        </Modal>
      )}

      {addCardOpen && (
        <AddCardDrawer
          onClose={() => setAddCardOpen(false)}
          onSaved={async () => {
            setAddCardOpen(false);
            try {
              await reloadMethods();
            } catch {
              // The list refreshes on the next visit.
            }
          }}
        />
      )}
    </div>
  );
}
