import React from 'react';
import { Alert, Button, money } from '../../components/ui';
import type { CompletedTopUp } from './useTopUpSubmission';

export function TopUpDoneStep({ completed, onClose }: { completed: CompletedTopUp; onClose: () => void }) {
  return (
    <>
      <div className="flex-1 space-y-4 overflow-y-auto p-5" data-testid="topup-result">
        <Alert tone="ok" title="Thank you for topping up">
          {money(completed.amount)} was added to your wallet with your {completed.card}. Thanks for using
          PokéMart.
        </Alert>
      </div>
      <div className="border-t border-line bg-surface-2 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <Button variant="primary" onClick={onClose} data-testid="topup-done" className="w-full">
          Done
        </Button>
      </div>
    </>
  );
}
