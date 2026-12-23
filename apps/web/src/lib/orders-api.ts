import type {
  PurchasesPageResponse,
  PurchaseItem,
  CheckoutLineRequest,
  CheckoutResponse,
  CreatePurchaseRequest,
  ShipmentItem,
  CreateItemPurchaseRequest,
  ItemPurchase,
} from '../types/api';
import { request } from './http-client';
export const ordersApi = {
  async createItemPurchase(purchase: CreateItemPurchaseRequest): Promise<ItemPurchase> {
    const result = await request<PurchaseItem>('/api/purchases', {
      method: 'POST',
      body: JSON.stringify(purchase),
    });
    const item = result.item;
    if (!item) throw new Error('Unexpected purchase response: missing item');
    return {
      purchaseId: result.purchaseId,
      itemId: item.id,
      itemName: item.name,
      quantity: result.quantity,
      unitPrice: result.pricing.unitPrice,
      totalPrice: result.pricing.totalPrice,
      createdAt: result.createdAt,
    };
  },

  // Purchases
  // One history for both kinds; `kind` narrows it to Pokémon or item orders.
  async getPurchases(limit = 10, offset = 0, kind?: 'POKEMON' | 'ITEM'): Promise<PurchasesPageResponse> {
    return request<PurchasesPageResponse>(
      `/api/purchases?limit=${limit}&offset=${offset}${kind ? `&kind=${kind}` : ''}`,
    );
  },

  async createPurchase(purchase: CreatePurchaseRequest): Promise<PurchaseItem> {
    return request<PurchaseItem>('/api/purchases', {
      method: 'POST',
      body: JSON.stringify(purchase),
    });
  },

  /**
   * Buys a whole bag as one unit: every line is bought, or none is and nothing is charged. The checkoutId is the
   * idempotency key: sending it again with the same bag returns the first result instead of buying twice.
   */
  async createCheckout(
    checkoutId: string,
    lines: CheckoutLineRequest[],
    quote?: { quoteId: string; couponCode?: string },
  ): Promise<CheckoutResponse> {
    return request<CheckoutResponse>('/api/checkouts', {
      method: 'POST',
      body: JSON.stringify({ checkoutId, lines, ...quote }),
    });
  },

  async getPurchase(purchaseId: string): Promise<PurchaseItem> {
    return request<PurchaseItem>(`/api/purchases/${encodeURIComponent(purchaseId)}`);
  },

  async getShipment(purchaseId: string): Promise<ShipmentItem> {
    return request<ShipmentItem>(`/api/purchases/${purchaseId}/shipment`);
  },
};
