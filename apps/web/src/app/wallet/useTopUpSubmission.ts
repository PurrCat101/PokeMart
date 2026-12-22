import { useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { cardErrorMessage } from '../../components/AddCardDrawer';
import { cardPayload } from '../../components/CardFields';
import { writeStored } from '../../lib/safe-storage';
import { isUncertainTopUp } from '../../lib/payment-outcome';
import type { TopUpForm } from './useTopUpForm';
import type { useTopUpRecovery } from './useTopUpRecovery';

export type TopUpResult = { tone: 'danger' | 'warn'; title: string; message: string };
export type CompletedTopUp = { amount: number; card: string };

type Options = {
  form: TopUpForm;
  recovery: ReturnType<typeof useTopUpRecovery>;
  isSubmitting: boolean;
  setIsSubmitting: (value: boolean) => void;
  /** The outcome is unknown: the drawer closes and recovery follows the saved id. */
  onTracking: () => void;
  /** Nothing is being followed: the drawer goes back to the amount step. */
  onSettled: (completed: CompletedTopUp | null) => void;
  reloadMethods: () => Promise<void>;
  refreshAccount: () => Promise<void>;
};

/** Sends one top-up. Deciding what happened to it afterwards belongs to useTopUpRecovery. */
export function useTopUpSubmission({
  form,
  recovery,
  isSubmitting,
  setIsSubmitting,
  onTracking,
  onSettled,
  reloadMethods,
  refreshAccount,
}: Options) {
  const [result, setResult] = useState<TopUpResult | null>(null);
  const { storageKey, pendingId, setTracking, readPending, settle } = recovery;

  const submit = async () => {
    if (isSubmitting || !storageKey || pendingId) return;
    setResult(null);
    const track = (id: string) => {
      onTracking();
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
      onSettled(null);
      setResult({
        tone: 'danger',
        title: 'Top-up not sent',
        message:
          'Your browser could not save the payment reference, so you were not charged. Allow site storage or free up space, then try again.',
      });
      return;
    }
    setIsSubmitting(true);
    const { amount, isNewCard, saveNewCard, newCard, effectiveId, sourceLabel } = form;
    const source = isNewCard
      ? { card: { ...cardPayload(newCard), save: saveNewCard } }
      : { paymentMethodId: effectiveId };
    try {
      const topUp = await api.createTopUp(topUpId, amount, source);
      if (topUp.status === 'COMPLETED') {
        settle(storageKey, topUpId);
        form.forgetNewCard();
        onSettled({ amount, card: sourceLabel });
      } else {
        onSettled(null);
        track(topUpId);
      }
    } catch (err) {
      // Declines and failures are reported in the drawer, after the code step, so the trainer can change the card there.
      onSettled(null);
      if (!(err instanceof ApiError) || isUncertainTopUp(err)) {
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
      } else if (err.code === 'PAYMENT_METHOD_NOT_FOUND') {
        setResult({
          tone: 'warn',
          title: 'That card is unavailable',
          message: 'Save the card again or choose another card.',
        });
        form.setPaidWith(null);
      } else if (err.code === 'PAYMENT_METHOD_REQUIRED') {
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
      await refreshAccount();
      setIsSubmitting(false);
    }
  };

  return { result, setResult, submit };
}
