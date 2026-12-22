import type { WalletData, TopUp, PaymentMethod, PaymentMethodList } from '../types/api';
import { request } from './http-client';
export const walletApi = {
  async listPaymentMethods(): Promise<PaymentMethodList> {
    return request<PaymentMethodList>('/api/wallet/payment-methods');
  },
  async addPaymentMethod(input: {
    cardNumber: string;
    expMonth: number;
    expYear: number;
  }): Promise<PaymentMethod> {
    return request<PaymentMethod>('/api/wallet/payment-methods', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  transactions(params: URLSearchParams) {
    return request<{
      items: Array<{
        entryId: string;
        kind: string;
        referenceId: string;
        delta: number;
        balanceAfter: number;
        occurredAt: string;
      }>;
      nextCursor: string | null;
    }>('/api/wallet/transactions?' + params.toString());
  },
  async getTopUp(id: string): Promise<TopUp> {
    return request<TopUp>('/api/wallet/top-ups/' + encodeURIComponent(id));
  },
  async createTopUp(
    topUpId: string,
    amount: number,
    source:
      | { paymentMethodId: string }
      | { card: { cardNumber: string; expMonth: number; expYear: number; save: boolean } },
  ): Promise<TopUp> {
    return request<TopUp>('/api/wallet/top-ups', {
      method: 'POST',
      body: JSON.stringify({ topUpId, amount, ...source }),
    });
  },
  async deletePaymentMethod(id: string): Promise<void> {
    await request<void>(`/api/wallet/payment-methods/${id}`, { method: 'DELETE' });
  },

  // Wallet
  async getWallet(): Promise<{ wallet: WalletData }> {
    return request<{ wallet: WalletData }>('/api/wallet');
  },
};
