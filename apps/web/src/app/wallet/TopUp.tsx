'use client';

import React, { useState } from 'react';
import { Card } from './fields';
import { useApp } from '../../contexts/AppContext';
import { Alert, Button, Modal, ModalHeader } from '../../components/ui';
import { WalletIcon } from '../../components/icons';
import type { PaymentMethod } from '../../types/api';
import { TopUpAmountStep } from './TopUpAmountStep';
import { TopUpDoneStep } from './TopUpDoneStep';
import { TopUpOtpStep } from './TopUpOtpStep';
import { useTopUpForm } from './useTopUpForm';
import { useTopUpRecovery } from './useTopUpRecovery';
import { type CompletedTopUp, useTopUpSubmission } from './useTopUpSubmission';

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
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [completed, setCompleted] = useState<CompletedTopUp | null>(null);
  const form = useTopUpForm(methods);
  const recovery = useTopUpRecovery(signedInUserId, isSubmitting, refreshAccountSafely);
  const { storageKey, current, pendingId, setTracking, readPending } = recovery;
  const { result, setResult, submit } = useTopUpSubmission({
    form,
    recovery,
    isSubmitting,
    setIsSubmitting,
    onTracking: () => setTopUpOpen(false),
    onSettled: (done) => {
      setCompleted(done);
      setStep(done ? 'done' : 'amount');
    },
    reloadMethods,
    refreshAccount: refreshAccountSafely,
  });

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
    setResult(null);
    setCompleted(null);
  };

  const continueFromAmount = () => {
    if (form.isNewCard) {
      form.setNewCardTouched(true);
      if (Object.keys(form.newErrors).length > 0) return;
    }
    setResult(null);
    setStep('otp');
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
            <TopUpAmountStep
              form={form}
              alert={resultAlert}
              isSubmitting={isSubmitting}
              onContinue={continueFromAmount}
            />
          )}
          {step === 'otp' && (
            <TopUpOtpStep
              amount={form.amount}
              sourceLabel={form.sourceLabel}
              isSubmitting={isSubmitting}
              onBack={() => setStep('amount')}
              onVerified={() => void submit()}
            />
          )}
          {step === 'done' && completed && <TopUpDoneStep completed={completed} onClose={closeTopUp} />}
        </Modal>
      )}
    </>
  );
}
