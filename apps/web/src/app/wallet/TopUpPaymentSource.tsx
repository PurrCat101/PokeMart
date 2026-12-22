import React from 'react';
import { CardFields } from '../../components/CardFields';
import { cardLabel } from './fields';
import { NEW_CARD, type TopUpForm } from './useTopUpForm';

export function TopUpPaymentSource({ form }: { form: TopUpForm }) {
  return (
    <div className="space-y-3">
      <p className="text-xs text-fg-muted">Paid with</p>
      <select
        value={form.effectiveId}
        onChange={(event) => {
          form.setPaidWith(event.target.value);
          form.setNewCardTouched(false);
        }}
        data-testid="paid-with-select"
        aria-label="Paid with"
        className="block min-h-11 w-full rounded-md border border-line-strong bg-surface px-3 text-base text-fg outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        {form.methods.map((method) => (
          <option key={method.id} value={method.id} data-testid={`payment-method-${method.id}`}>
            {cardLabel(method)} · exp {String(method.expMonth).padStart(2, '0')}/
            {String(method.expYear).slice(-2)}
          </option>
        ))}
        <option value={NEW_CARD} data-testid="paid-with-new">
          Use a new card
        </option>
      </select>

      {form.isNewCard && (
        <div className="space-y-4 rounded-md border border-line bg-surface-2 p-4">
          <CardFields
            card={form.newCard}
            onChange={form.setNewCard}
            errors={form.newErrors}
            touched={form.newCardTouched}
          />
          <label className="flex cursor-pointer items-start gap-3 text-sm">
            <input
              type="checkbox"
              checked={form.saveNewCard}
              onChange={(event) => form.setSaveNewCard(event.target.checked)}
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
  );
}
