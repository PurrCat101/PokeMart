'use client';

import { Card, Field, inputClass, cardLabel } from './fields';
import React, { useState } from 'react';
import { writeStored } from '../../lib/safe-storage';
import { useApp } from '../../contexts/AppContext';
import { ApiError, api } from '../../lib/api';
import { Alert, Button, Modal, ModalHeader, cx, money } from '../../components/ui';
import { WalletIcon } from '../../components/icons';
import { cardErrorMessage } from '../../components/AddCardDrawer';
import {
  CardFields,
  type CardErrors,
  type CardForm,
  cardDigits,
  cardPayload,
  validateCard,
} from '../../components/CardFields';
import type { PaymentMethod } from '../../types/api';
import { useTopUpRecovery } from './useTopUpRecovery';
const MIN_AMOUNT = 1;
const MAX_AMOUNT = 10000;
const PRESETS = [100, 500, 1000];
/** The one-time code the lab accepts. A real bank sends a random code to the cardholder's phone instead. */
const LAB_OTP = '123456';
const NEW_CARD = 'new';
const EMPTY_CARD: CardForm = { number: '', expiry: '', cvc: '' };

type Result = { tone: 'danger' | 'warn'; title: string; message: string };
type Step = 'amount' | 'otp' | 'done';

export function TopUp({
  methods,
  signedInUserId,
  reloadMethods,
}: {
  methods: PaymentMethod[];
  signedInUserId: string;
  reloadMethods: () => Promise<void>;
}) {
  const { refreshAccountSafely } = useApp();
  const [topUpOpen, setTopUpOpen] = useState(false);
  const [step, setStep] = useState<Step>('amount');
  const [amountText, setAmountText] = useState('100');
  // null means "not chosen yet": the first saved card, or a new card when there are none.
  const [paidWith, setPaidWith] = useState<string | null>(null);
  const [newCard, setNewCard] = useState<CardForm>(EMPTY_CARD);
  const [newCardTouched, setNewCardTouched] = useState(false);
  const [saveNewCard, setSaveNewCard] = useState(false);
  const [otp, setOtp] = useState('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [result, setResult] = useState<Result | null>(null);
  const [completed, setCompleted] = useState<{ amount: number; card: string } | null>(null);
  const { storageKey, current, pendingId, setTracking, readPending, settle } = useTopUpRecovery(
    signedInUserId,
    isSubmitting,
    refreshAccountSafely,
  );
  const amount = Number(amountText);
  const isValidAmount =
    /^\d+$/.test(amountText) && Number.isInteger(amount) && amount >= MIN_AMOUNT && amount <= MAX_AMOUNT;
  const effectiveId =
    paidWith === NEW_CARD || (paidWith !== null && methods.some((m) => m.id === paidWith))
      ? (paidWith as string)
      : (methods[0]?.id ?? NEW_CARD);
  const isNewCard = effectiveId === NEW_CARD;
  const selectedMethod = methods.find((m) => m.id === effectiveId) ?? null;
  const newErrors: CardErrors = validateCard(newCard);
  const sourceLabel = isNewCard
    ? `new card •••• ${cardDigits(newCard).slice(-4) || '----'}`
    : selectedMethod
      ? cardLabel(selectedMethod)
      : '';

  const openTopUp = () => {
    // Unreadable storage still opens the drawer: submitting explains the problem and sends nothing.
    if (!storageKey || readPending(storageKey).id) return;
    setTracking(null);
    setResult(null);
    setCompleted(null);
    setStep('amount');
    setTopUpOpen(true);
  };

  const closeTopUp = () => {
    setTopUpOpen(false);
    setStep('amount');
    setOtp('');
    setOtpError(null);
    setResult(null);
    setCompleted(null);
  };

  const continueFromAmount = () => {
    if (isNewCard) {
      setNewCardTouched(true);
      if (Object.keys(newErrors).length > 0) return;
    }
    setResult(null);
    setStep('otp');
  };

  const submitTopUp = async () => {
    if (isSubmitting || !storageKey || pendingId) return;
    setResult(null);
    const track = (id: string) => {
      setTopUpOpen(false);
      setTracking({ key: storageKey, id, message: 'Checking your top-up. Please wait before paying again.' });
    };
    const saved = readPending(storageKey);
    if (saved.id) {
      track(saved.id);
      return;
    }
    // Persist only the reference so a reload can resume the status check. Without it, send nothing.
    const topUpId = crypto.randomUUID();
    if (!saved.ok || !writeStored('session', storageKey, topUpId)) {
      setStep('amount');
      setOtp('');
      setResult({
        tone: 'danger',
        title: 'Top-up not sent',
        message:
          'Your browser could not save the payment reference, so you were not charged. Allow site storage or free up space, then try again.',
      });
      return;
    }
    setIsSubmitting(true);
    const label = sourceLabel;
    const source = isNewCard
      ? { card: { ...cardPayload(newCard), save: saveNewCard } }
      : { paymentMethodId: effectiveId };
    try {
      const topUp = await api.createTopUp(topUpId, amount, source);
      if (topUp.status === 'COMPLETED') {
        settle(storageKey, topUpId);
        setCompleted({ amount, card: label });
        setStep('done');
        setNewCard(EMPTY_CARD);
        setNewCardTouched(false);
        setSaveNewCard(false);
        setPaidWith(null);
      } else {
        setStep('amount');
        track(topUpId);
      }
      setOtp('');
    } catch (err) {
      // Declines and failures are reported in the drawer, after the code step, so the trainer can change the card there.
      setStep('amount');
      setOtp('');
      if (
        !(err instanceof ApiError) ||
        err.status === 0 ||
        err.status >= 500 ||
        err.code === 'TOP_UP_DUPLICATE'
      ) {
        track(topUpId);
        return;
      }
      settle(storageKey, topUpId);
      if (err.code === 'PAYMENT_FAILED') {
        setResult({
          tone: 'danger',
          title: 'Payment declined',
          message:
            'The payment provider declined this top-up. Your balance has not changed. Try another card.',
        });
      } else if (err instanceof ApiError && err.code === 'PAYMENT_METHOD_NOT_FOUND') {
        setResult({
          tone: 'warn',
          title: 'That card is unavailable',
          message: 'Save the card again or choose another card.',
        });
        setPaidWith(null);
      } else if (err instanceof ApiError && err.code === 'PAYMENT_METHOD_REQUIRED') {
        setResult({ tone: 'warn', title: 'Choose a card', message: 'Enter a card to pay.' });
      } else {
        setResult({
          tone: 'danger',
          title: isNewCard ? 'Card not accepted' : 'Top-up failed',
          message: cardErrorMessage(err),
        });
      }
    } finally {
      if (isNewCard && saveNewCard) await reloadMethods();
      await refreshAccountSafely();
      setIsSubmitting(false);
    }
  };

  const verifyCode = () => {
    if (otp !== LAB_OTP) {
      setOtpError('The code is incorrect. Try again.');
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
    <>
      <Card title="Top up" id="top-up" data-testid="topup-card">
        <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm text-fg-muted">
            Add money to your wallet. Pay with a saved card or a new one.
          </p>
          {current && (
            <p role="status" data-testid="topup-status">
              {current.message}
            </p>
          )}
          <Button
            variant="primary"
            disabled={!!pendingId || isSubmitting}
            onClick={openTopUp}
            data-testid="topup-open"
            className="sm:shrink-0"
          >
            Top up
          </Button>
        </div>
      </Card>
      {topUpOpen && (
        <Modal
          variant="drawer"
          onClose={closeTopUp}
          labelledBy="topup-title"
          testId="topup-drawer"
          dismissible={!isSubmitting}
        >
          <ModalHeader
            id="topup-title"
            icon={<WalletIcon className="h-5 w-5" />}
            title={step === 'amount' ? 'Top up' : step === 'otp' ? 'Verification' : 'Thank you'}
            subtitle={step === 'amount' ? 'Money goes to your trainer wallet' : undefined}
            onClose={closeTopUp}
            closeTestId="topup-close"
            hideClose={isSubmitting}
          />

          {step === 'amount' && (
            <>
              <div className="flex-1 space-y-5 overflow-y-auto p-5">
                {resultAlert}

                <div>
                  <p className="text-xs text-fg-muted">Amount</p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {PRESETS.map((preset) => (
                      <Button
                        key={preset}
                        variant={amountText === String(preset) ? 'primary' : 'secondary'}
                        size="sm"
                        onClick={() => setAmountText(String(preset))}
                        data-testid={`topup-preset-${preset}`}
                      >
                        <span className="font-mono tabular-nums">{money(preset)}</span>
                      </Button>
                    ))}
                  </div>
                </div>

                <Field
                  label={`Or enter an amount (${MIN_AMOUNT.toLocaleString()} – ${MAX_AMOUNT.toLocaleString()})`}
                  error={
                    amountText.length > 0 && !isValidAmount
                      ? `Enter a whole amount from ${MIN_AMOUNT} to ${MAX_AMOUNT.toLocaleString()}.`
                      : undefined
                  }
                >
                  <input
                    type="text"
                    inputMode="numeric"
                    value={amountText}
                    onChange={(event) => setAmountText(event.target.value.replace(/[^\d]/g, '').slice(0, 5))}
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
                        {cardLabel(method)} · exp {String(method.expMonth).padStart(2, '0')}/
                        {String(method.expYear).slice(-2)}
                      </option>
                    ))}
                    <option value={NEW_CARD} data-testid="paid-with-new">
                      Use a new card
                    </option>
                  </select>

                  {isNewCard && (
                    <div className="space-y-4 rounded-md border border-line bg-surface-2 p-4">
                      <CardFields
                        card={newCard}
                        onChange={setNewCard}
                        errors={newErrors}
                        touched={newCardTouched}
                      />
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
                          <span className="mt-0.5 block text-xs text-fg-muted">
                            Off means it is used for this top-up only.
                          </span>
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
                    <dd className="font-mono tabular-nums">{isValidAmount ? money(amount) : '—'}</dd>
                  </div>
                </dl>
                <Button
                  variant="primary"
                  onClick={continueFromAmount}
                  disabled={!isValidAmount || isSubmitting}
                  data-testid="topup-continue"
                  className="w-full"
                >
                  Continue{' '}
                  <span className="font-mono tabular-nums">{isValidAmount ? money(amount) : ''}</span>
                </Button>
              </div>
            </>
          )}

          {step === 'otp' && (
            <>
              <form
                id="topup-otp-form"
                className="flex-1 space-y-6 overflow-y-auto p-5"
                onSubmit={(event) => {
                  event.preventDefault();
                  verifyCode();
                }}
              >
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
                        'flex h-14 w-11 items-center justify-center rounded-md border font-mono text-2xl tabular-nums',
                        otpError
                          ? 'border-danger'
                          : index === otp.length
                            ? 'border-brand'
                            : 'border-line-strong',
                      )}
                    >
                      {otp[index] ?? ''}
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
                      setOtp(event.target.value.replace(/\D/g, '').slice(0, 6));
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
                <Button
                  type="submit"
                  form="topup-otp-form"
                  variant="primary"
                  disabled={otp.length !== 6 || isSubmitting}
                  data-testid="otp-submit"
                  className="w-full"
                >
                  {isSubmitting ? 'Processing…' : 'Verify'}
                </Button>
                <Button
                  variant="secondary"
                  onClick={() => setStep('amount')}
                  disabled={isSubmitting}
                  data-testid="otp-back"
                  className="w-full"
                >
                  Back
                </Button>
              </div>
            </>
          )}

          {step === 'done' && completed && (
            <>
              <div className="flex-1 space-y-4 overflow-y-auto p-5" data-testid="topup-result">
                <Alert tone="ok" title="Thank you for topping up">
                  {money(completed.amount)} was added to your wallet with your {completed.card}. Thanks for
                  using PokéMart.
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
    </>
  );
}
