import React from 'react';
import { Button, money } from '../../components/ui';
import { Field, inputClass } from './fields';
import { TopUpPaymentSource } from './TopUpPaymentSource';
import { MAX_AMOUNT, MIN_AMOUNT, type TopUpForm } from './useTopUpForm';

const PRESETS = [100, 500, 1000];

type Props = { form: TopUpForm; alert: React.ReactNode; isSubmitting: boolean; onContinue: () => void };

export function TopUpAmountStep({ form, alert, isSubmitting, onContinue }: Props) {
  return (
    <>
      <div className="flex-1 space-y-5 overflow-y-auto p-5">
        {alert}

        <div>
          <p className="text-xs text-fg-muted">Amount</p>
          <div className="mt-2 flex flex-wrap gap-2">
            {PRESETS.map((preset) => (
              <Button
                key={preset}
                variant={form.amountText === String(preset) ? 'primary' : 'secondary'}
                size="sm"
                onClick={() => form.setAmountText(String(preset))}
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
            form.amountText.length > 0 && !form.isValidAmount
              ? `Enter a whole amount from ${MIN_AMOUNT} to ${MAX_AMOUNT.toLocaleString()}.`
              : undefined
          }
        >
          <input
            type="text"
            inputMode="numeric"
            value={form.amountText}
            onChange={(event) => form.setAmountText(event.target.value.replace(/[^\d]/g, '').slice(0, 5))}
            data-testid="topup-amount"
            aria-invalid={form.amountText.length > 0 && !form.isValidAmount}
            className={inputClass(form.amountText.length > 0 && !form.isValidAmount)}
          />
        </Field>

        <TopUpPaymentSource form={form} />
      </div>

      <div className="space-y-4 border-t border-line bg-surface-2 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <dl className="space-y-1.5 text-sm">
          <div className="flex justify-between">
            <dt className="text-fg-muted">Top-up amount</dt>
            <dd className="font-mono tabular-nums">{form.isValidAmount ? money(form.amount) : '—'}</dd>
          </div>
        </dl>
        <Button
          variant="primary"
          onClick={onContinue}
          disabled={!form.isValidAmount || isSubmitting}
          data-testid="topup-continue"
          className="w-full"
        >
          Continue{' '}
          <span className="font-mono tabular-nums">{form.isValidAmount ? money(form.amount) : ''}</span>
        </Button>
      </div>
    </>
  );
}
