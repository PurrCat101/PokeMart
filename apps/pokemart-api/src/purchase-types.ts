import type { RowDataPacket } from 'mysql2/promise';

export type ProductKind = 'pokemon' | 'item';

/** A purchase as selected from the database, or as assembled right after it was written. */
export type PurchaseRecord = {
  id: string;
  kind: 'POKEMON' | 'ITEM';
  pokemonId: number | null;
  pokemonName: string | null;
  itemId: number | null;
  itemName: string | null;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  discountAmount?: number;
  createdAt: Date | string;
  checkoutId?: string | null;
};

export type ListingRow = RowDataPacket & {
  price: number;
  stock: number;
  active: number;
  required_kyc_level: number | null;
  name: string;
};

export type ShipmentRow = RowDataPacket & {
  purchase_id: string;
  processing_status: string;
  delivery_status: string;
  tracking_number: string | null;
  attempt_count: number;
  last_error_message: string | null;
  created_at: Date;
  updated_at: Date;
};

export type PurchaseDto = {
  id: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  discountAmount?: number;
  netAmount?: number;
  createdAt: string;
  checkoutId?: string;
} & (
  | { kind: 'POKEMON'; pokemonId: number; pokemonName: string | null }
  | { kind: 'ITEM'; itemId: number; itemName: string | null }
);
