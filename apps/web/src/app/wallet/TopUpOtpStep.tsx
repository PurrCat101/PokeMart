import React, { useState } from 'react';
import { Button, cx, money } from '../../components/ui';

/** The one-time code the lab accepts. A real bank sends a random code to the cardholder's phone instead. */
const LAB_OTP = '123456';

type Props = {
  amount: number;
  sourceLabel: string;
  isSubmitting: boolean;
  onBack: () => void;
  onVerified: () => void;
};

/** The code is kept here, so leaving the step clears it. */
export function TopUpOtpStep({ amount, sourceLabel, isSubmitting, onBack, onVerified }: Props) {
  const [otp, setOtp] = useState('');
  const [otpError, setOtpError] = useState<string | null>(null);
  const verifyCode = () => {
    if (otp !== LAB_OTP) {
      setOtpError('The code is incorrect. Try again.');
      return;
    }
    setOtpError(null);
    onVerified();
  };

  return (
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
                otpError ? 'border-danger' : index === otp.length ? 'border-brand' : 'border-line-strong',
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
          onClick={onBack}
          disabled={isSubmitting}
          data-testid="otp-back"
          className="w-full"
        >
          Back
        </Button>
      </div>
    </>
  );
}
