"use client";

import React from "react";
import { cx } from "./ui";

export type CardForm = { number: string; expiry: string; cvc: string };
export type CardErrors = Partial<Record<keyof CardForm, string>>;

/** Luhn checksum: the check every card number passes, so a mistyped number is caught before it is sent. */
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

/** Groups the digits in fours as they are typed ("4242 4242 4242 4242"), up to 16 digits. */
export function formatCardNumber(raw: string): string {
  return raw.replace(/\D/g, "").slice(0, 16).replace(/(\d{4})(?=\d)/g, "$1 ");
}

export function cardDigits(card: CardForm): string {
  return card.number.replace(/\s/g, "");
}

export function validateCard(card: CardForm): CardErrors {
  const errors: CardErrors = {};
  const digits = cardDigits(card);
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

/** The fields the API takes for a card. The CVC is checked here and never sent. */
export function cardPayload(card: CardForm): { cardNumber: string; expMonth: number; expYear: number } {
  const [month, year] = card.expiry.split("/").map(Number);
  return { cardNumber: cardDigits(card), expMonth: month, expYear: 2000 + year };
}

const inputClass = (invalid: boolean) =>
  cx(
    "block min-h-11 w-full rounded-md border bg-surface px-3 font-mono text-base tabular-nums outline-none transition-colors focus-visible:ring-2 focus-visible:ring-brand",
    invalid ? "border-danger" : "border-line-strong hover:border-fg-subtle",
  );

function Field({ label, error, children }: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-sm font-medium">{label}</span>
      <div className="mt-1.5">{children}</div>
      {error && <span className="mt-1 block text-xs text-danger">{error}</span>}
    </label>
  );
}

/** Card number, expiry and CVC. Used by the add-card drawer and by a one-time card in the top-up drawer. */
export function CardFields({
  card,
  onChange,
  errors,
  touched,
  autoFocus = false,
}: {
  card: CardForm;
  onChange: (next: CardForm) => void;
  errors: CardErrors;
  touched: boolean;
  autoFocus?: boolean;
}) {
  return (
    <div className="space-y-4">
      <Field label="Card number" error={touched ? errors.number : undefined}>
        <input
          type="text"
          inputMode="numeric"
          autoComplete="cc-number"
          placeholder="4242 4242 4242 4242"
          value={card.number}
          maxLength={19}
          onChange={(event) => onChange({ ...card, number: formatCardNumber(event.target.value) })}
          data-testid="card-number"
          data-autofocus={autoFocus ? "" : undefined}
          aria-invalid={touched && !!errors.number}
          className={inputClass(touched && !!errors.number)}
        />
      </Field>

      <div className="grid grid-cols-2 gap-3">
        <Field label="Expiry (MM/YY)" error={touched ? errors.expiry : undefined}>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="cc-exp"
            placeholder="12/30"
            value={card.expiry}
            onChange={(event) => onChange({ ...card, expiry: event.target.value.replace(/[^\d/]/g, "").slice(0, 5) })}
            data-testid="card-expiry"
            aria-invalid={touched && !!errors.expiry}
            className={inputClass(touched && !!errors.expiry)}
          />
        </Field>
        <Field label="CVC" error={touched ? errors.cvc : undefined}>
          <input
            type="text"
            inputMode="numeric"
            autoComplete="cc-csc"
            placeholder="123"
            value={card.cvc}
            onChange={(event) => onChange({ ...card, cvc: event.target.value.replace(/\D/g, "").slice(0, 3) })}
            data-testid="card-cvc"
            aria-invalid={touched && !!errors.cvc}
            className={inputClass(touched && !!errors.cvc)}
          />
        </Field>
      </div>
    </div>
  );
}
