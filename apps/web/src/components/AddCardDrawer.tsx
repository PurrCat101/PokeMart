"use client";

import React, { useState } from "react";
import { ApiError, api } from "../lib/api";
import { Alert, Button, Modal, ModalHeader } from "./ui";
import { WalletIcon } from "./icons";
import { CardFields, type CardErrors, type CardForm, cardPayload, validateCard } from "./CardFields";
import type { PaymentMethod } from "../types/api";

const EMPTY_CARD: CardForm = { number: "", expiry: "", cvc: "" };

/** Errors from the API that mean the card itself was refused, with the message a trainer should see. */
export function cardErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.code === "PAYMENT_METHOD_INVALID") return "This card number is not valid. Check the number and try again.";
  if (err instanceof ApiError && err.code === "PAYMENT_METHOD_REJECTED") return "This card is not accepted in the lab. Use one of the test cards.";
  if (err instanceof ApiError && err.code === "PAYMENT_METHOD_EXPIRED") return "This card has expired.";
  return err instanceof Error ? err.message : "Please try again.";
}

/**
 * Add a card to the trainer's account from the wallet page. The number goes to the payment provider through the API,
 * which keeps only the provider's id, brand, last4 and expiry. The form does not keep the number after it is saved.
 */
export function AddCardDrawer({ onClose, onSaved }: { onClose: () => void; onSaved: (method: PaymentMethod) => void }) {
  const [card, setCard] = useState<CardForm>(EMPTY_CARD);
  const [touched, setTouched] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const errors: CardErrors = validateCard(card);

  const submit = async () => {
    setTouched(true);
    setServerError(null);
    if (Object.keys(errors).length > 0 || submitting) return;
    setSubmitting(true);
    try {
      const created = await api.addPaymentMethod(cardPayload(card));
      onSaved(created);
    } catch (err) {
      setSubmitting(false);
      setServerError(cardErrorMessage(err));
    }
  };

  return (
    <Modal variant="drawer" onClose={onClose} labelledBy="add-card-title" testId="add-card-drawer" dismissible={!submitting}>
      <ModalHeader
        id="add-card-title"
        icon={<WalletIcon className="h-5 w-5" />}
        title="Add payment method"
        subtitle="Checked by the lab's payment simulator"
        onClose={onClose}
        closeTestId="add-card-close"
        hideClose={submitting}
      />

      <form
        id="add-card-form"
        className="flex min-h-0 flex-1 flex-col"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="flex-1 space-y-4 overflow-y-auto p-5">
          <CardFields card={card} onChange={setCard} errors={errors} touched={touched} autoFocus />

          {serverError && (
            <Alert tone="danger" title="Card not saved" data-testid="card-error">
              {serverError}
            </Alert>
          )}
        </div>
      </form>

      <div className="border-t border-line bg-surface-2 p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <Button type="submit" form="add-card-form" variant="primary" disabled={submitting} data-testid="card-save" className="w-full">
          {submitting ? "Adding…" : "Add card"}
        </Button>
      </div>
    </Modal>
  );
}
