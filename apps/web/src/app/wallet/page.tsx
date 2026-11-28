"use client";

import React, { useState } from "react";
import { useApp } from "../../contexts/AppContext";
import { ApiError, api } from "../../lib/api";
import { Alert, Button, EmptyState, Skeleton, cx, money } from "../../components/ui";
import { UserIcon, WalletIcon } from "../../components/icons";

const MIN_AMOUNT = 1;
const MAX_AMOUNT = 10000;
const PRESETS = [100, 500, 1000];
/** The one-time code the lab accepts. A real bank sends a random code to the cardholder's phone instead. */
const LAB_OTP = "123456";

type Result = { tone: "ok" | "danger" | "warn"; title: string; message: string };
type Step = "amount" | "card" | "otp";
type CardForm = { name: string; number: string; expiry: string; cvc: string };
const EMPTY_CARD: CardForm = { name: "", number: "", expiry: "", cvc: "" };

/** Luhn checksum: the check every card number passes, so a mistyped number is caught before the code step. */
function passesLuhn(digits: string): boolean {
  let sum = 0;
  let double = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let value = Number(digits[i]);
    if (double) {
      value *= 2;
      if (value > 9) value -= 9;
    }
    sum += value;
    double = !double;
  }
  return sum % 10 === 0;
}

/** Lab test card: 4000 0000 0000 0002 is declined by the payment mock. Any other valid number succeeds. */
const DECLINE_TEST_CARD = "4000000000000002";
function labFaultFor(number: string): "decline" | undefined {
  return number.replace(/\s/g, "") === DECLINE_TEST_CARD ? "decline" : undefined;
}

function cardErrors(card: CardForm): Partial<Record<keyof CardForm, string>> {
  const errors: Partial<Record<keyof CardForm, string>> = {};
  if (card.name.trim().length < 2) errors.name = "Enter the name on the card.";
  const digits = card.number.replace(/\s/g, "");
  if (!/^\d{13,19}$/.test(digits) || !passesLuhn(digits)) errors.number = "Enter a valid card number.";
  const match = /^(\d{2})\/(\d{2})$/.exec(card.expiry);
  if (!match || Number(match[1]) < 1 || Number(match[1]) > 12) {
    errors.expiry = "Use MM/YY.";
  } else {
    const endOfMonth = new Date(2000 + Number(match[2]), Number(match[1]), 0, 23, 59, 59);
    if (endOfMonth < new Date()) errors.expiry = "This card has expired.";
  }
  if (!/^\d{3}$/.test(card.cvc)) errors.cvc = "Enter the 3-digit CVC.";
  return errors;
}

function Card({ title, children, id, ...rest }: { title: string; children: React.ReactNode; id?: string } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section id={id} className="scroll-mt-24 rounded-lg border border-line bg-surface" {...rest}>
      <h2 className="border-b border-line px-5 py-3 text-sm font-semibold">{title}</h2>
      <div className="p-5">{children}</div>
    </section>
  );
}

function Field({
  label,
  error,
  children,
}: {
  label: string;
  error?: string;
  children: React.ReactNode;
}) {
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
  const [step, setStep] = useState<Step>("amount");
  const [amountText, setAmountText] = useState("100");
  const [card, setCard] = useState<CardForm>(EMPTY_CARD);
  const [cardTouched, setCardTouched] = useState(false);
  const [otp, setOtp] = useState("");
  const [otpError, setOtpError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [result, setResult] = useState<Result | null>(null);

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
  const errors = cardErrors(card);
  const hasCardErrors = Object.keys(errors).length > 0;

  const submitTopUp = async () => {
    if (isSubmitting) return;
    setIsSubmitting(true);
    setResult(null);
    // A new id per attempt: the API refuses a reused id, and a top-up is only ever one payment.
    const topUpId = crypto.randomUUID();
    try {
      const topUp = await api.createTopUp(topUpId, amount, labFaultFor(card.number));
      if (topUp.status === "COMPLETED") {
        setResult({ tone: "ok", title: "Top-up complete", message: `${money(amount)} was added to your wallet.` });
      } else {
        setResult({ tone: "warn", title: "Top-up pending", message: "We are still waiting for the payment provider. Your balance will update when it is confirmed." });
      }
      setStep("amount");
      setCard(EMPTY_CARD);
      setOtp("");
    } catch (err) {
      if (err instanceof ApiError && err.code === "PAYMENT_FAILED") {
        setResult({ tone: "danger", title: "Payment declined", message: "The payment provider declined this top-up. Your balance has not changed." });
        setStep("card");
      } else if (err instanceof ApiError && err.code === "DEPENDENCY_UNAVAILABLE") {
        setResult({
          tone: "warn",
          title: "We could not confirm this top-up",
          message: "The payment provider did not answer. Check your balance in a moment before topping up again.",
        });
        setStep("amount");
      } else {
        setResult({ tone: "danger", title: "Top-up failed", message: err instanceof Error ? err.message : "Please try again." });
        setStep("amount");
      }
    } finally {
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

      <Card title={step === "amount" ? "Top up" : step === "card" ? "Card details" : "Confirm with code"} id="top-up" data-testid="topup-card">
        {step === "amount" && (
          <div className="space-y-4">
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

            <Button variant="primary" onClick={() => setStep("card")} disabled={!isValidAmount} data-testid="topup-continue" className="w-full">
              Continue <span className="font-mono tabular-nums">{isValidAmount ? money(amount) : ""}</span>
            </Button>
          </div>
        )}

        {step === "card" && (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              setCardTouched(true);
              if (!hasCardErrors) setStep("otp");
            }}
          >
            <Alert tone="info" title="Lab payment simulator">
              No real card is charged. Card details stay in this browser and are not sent to the server. Use any valid card number, for example 4242 4242 4242 4242.
            </Alert>

            <Field label="Name on card" error={cardTouched ? errors.name : undefined}>
              <input
                type="text"
                autoComplete="cc-name"
                value={card.name}
                onChange={(event) => setCard({ ...card, name: event.target.value })}
                data-testid="card-name"
                className={inputClass(cardTouched && !!errors.name)}
              />
            </Field>

            <Field label="Card number" error={cardTouched ? errors.number : undefined}>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="cc-number"
                placeholder="4242 4242 4242 4242"
                value={card.number}
                onChange={(event) => setCard({ ...card, number: event.target.value.replace(/[^\d ]/g, "").slice(0, 23) })}
                data-testid="card-number"
                className={inputClass(cardTouched && !!errors.number)}
              />
            </Field>

            <div className="grid grid-cols-2 gap-3">
              <Field label="Expiry (MM/YY)" error={cardTouched ? errors.expiry : undefined}>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="cc-exp"
                  placeholder="12/30"
                  value={card.expiry}
                  onChange={(event) => setCard({ ...card, expiry: event.target.value.replace(/[^\d/]/g, "").slice(0, 5) })}
                  data-testid="card-expiry"
                  className={inputClass(cardTouched && !!errors.expiry)}
                />
              </Field>
              <Field label="CVC" error={cardTouched ? errors.cvc : undefined}>
                <input
                  type="text"
                  inputMode="numeric"
                  autoComplete="cc-csc"
                  value={card.cvc}
                  onChange={(event) => setCard({ ...card, cvc: event.target.value.replace(/\D/g, "").slice(0, 3) })}
                  data-testid="card-cvc"
                  className={inputClass(cardTouched && !!errors.cvc)}
                />
              </Field>
            </div>

            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button variant="secondary" onClick={() => setStep("amount")} data-testid="card-back" className="sm:flex-1">
                Back
              </Button>
              <Button type="submit" variant="primary" data-testid="card-continue" className="sm:flex-1">
                Continue
              </Button>
            </div>
          </form>
        )}

        {step === "otp" && (
          <form
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault();
              verifyCode();
            }}
          >
            <p className="text-sm text-fg-muted">
              Enter the 6-digit code to confirm <span className="font-mono font-semibold text-fg">{money(amount)}</span>. In this lab the code is{" "}
              <span className="font-mono font-semibold text-fg" data-testid="otp-hint">
                {LAB_OTP}
              </span>
              .
            </p>

            <Field label="One-time code" error={otpError ?? undefined}>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                value={otp}
                onChange={(event) => {
                  setOtpError(null);
                  setOtp(event.target.value.replace(/\D/g, "").slice(0, 6));
                }}
                data-testid="otp-input"
                aria-invalid={!!otpError}
                className={cx(inputClass(!!otpError), "text-center text-xl tracking-[0.4em]")}
              />
            </Field>

            <div className="flex flex-col-reverse gap-2 sm:flex-row">
              <Button variant="secondary" onClick={() => setStep("card")} disabled={isSubmitting} data-testid="otp-back" className="sm:flex-1">
                Back
              </Button>
              <Button type="submit" variant="primary" disabled={otp.length !== 6 || isSubmitting} data-testid="otp-submit" className="sm:flex-1">
                {isSubmitting ? "Processing…" : <>Pay <span className="font-mono tabular-nums">{money(amount)}</span></>}
              </Button>
            </div>
          </form>
        )}

        {result && (
          <div className={step === "amount" ? "mt-4" : "mt-4"}>
            <Alert tone={result.tone} title={result.title} data-testid="topup-result">
              {result.message}
            </Alert>
          </div>
        )}
      </Card>
    </div>
  );
}
