import { useState } from 'react';
import { type CardErrors, type CardForm, cardDigits, validateCard } from '../../components/CardFields';
import type { PaymentMethod } from '../../types/api';
import { cardLabel } from './fields';

export const MIN_AMOUNT = 1;
export const MAX_AMOUNT = 10000;
export const NEW_CARD = 'new';
const EMPTY_CARD: CardForm = { number: '', expiry: '', cvc: '' };

/** What the trainer typed and chose: the amount and the card that pays. Nothing is sent from here. */
export function useTopUpForm(methods: PaymentMethod[]) {
  const [amountText, setAmountText] = useState('100');
  // null means "not chosen yet": the first saved card, or a new card when there are none.
  const [paidWith, setPaidWith] = useState<string | null>(null);
  const [newCard, setNewCard] = useState<CardForm>(EMPTY_CARD);
  const [newCardTouched, setNewCardTouched] = useState(false);
  const [saveNewCard, setSaveNewCard] = useState(false);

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

  const forgetNewCard = () => {
    setNewCard(EMPTY_CARD);
    setNewCardTouched(false);
    setSaveNewCard(false);
    setPaidWith(null);
  };

  return {
    amountText,
    setAmountText,
    amount,
    isValidAmount,
    methods,
    effectiveId,
    isNewCard,
    sourceLabel,
    setPaidWith,
    newCard,
    setNewCard,
    newErrors,
    newCardTouched,
    setNewCardTouched,
    saveNewCard,
    setSaveNewCard,
    forgetNewCard,
  };
}

export type TopUpForm = ReturnType<typeof useTopUpForm>;
