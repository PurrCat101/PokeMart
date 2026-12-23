import type {
  CatalogResponse,
  CatalogItem,
  InventoryResponse,
  ItemCatalogResponse,
  ItemInventoryEntry,
} from '../types/api';
import { request } from './http-client';
export const catalogApi = {
  // Catalog
  async getPokemonList(
    limit = 12,
    offset = 0,
    filters: { q?: string; type?: string; inStock?: boolean } = {},
  ): Promise<CatalogResponse> {
    const query = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (filters.q) query.set('q', filters.q);
    if (filters.type && filters.type !== 'all') query.set('type', filters.type);
    if (filters.inStock) query.set('inStock', 'true');
    return request<CatalogResponse>(`/api/pokemon?${query}`);
  },

  async getPokemonDetail(id: number): Promise<CatalogItem> {
    return request<CatalogItem>(`/api/pokemon/${id}`);
  },

  async getItemDetail(id: number) {
    const { item, listing } = await request<{
      item: { id: number; name: string; category: string | null; spriteUrl: string | null };
      listing: { price: number; availableStock: number; requiredKycLevel: 0 | 1 | 2 };
    }>(`/api/items/${id}`);
    return {
      ...item,
      price: listing.price,
      stock: listing.availableStock,
      requiredKycLevel: listing.requiredKycLevel,
    };
  },

  async getItemList(
    limit = 12,
    offset = 0,
    filters: { q?: string; category?: string; inStock?: boolean } = {},
  ): Promise<ItemCatalogResponse> {
    const query = new URLSearchParams({ limit: String(limit), offset: String(offset) });
    if (filters.q) query.set('q', filters.q);
    if (filters.category && filters.category !== 'all') query.set('category', filters.category);
    if (filters.inStock) query.set('inStock', 'true');
    const page = await request<{
      totalCount: number;
      page: { limit: number; offset: number };
      items: Array<{
        item: { id: number; name: string; category: string | null; spriteUrl: string | null };
        listing: { price: number; availableStock: number; requiredKycLevel: 0 | 1 | 2 };
      }>;
    }>(`/api/items?${query}`);
    // Public DTO groups item and listing like the Pokémon catalog; the item UI components use the flat view model.
    return {
      count: page.totalCount,
      limit: page.page.limit,
      offset: page.page.offset,
      results: page.items.map(({ item, listing }) => ({
        ...item,
        price: listing.price,
        stock: listing.availableStock,
        requiredKycLevel: listing.requiredKycLevel,
      })),
    };
  },

  async getItemCategories(): Promise<string[]> {
    const result = await request<{ categories: string[] }>('/api/item-categories');
    return result.categories;
  },

  // Inventory
  async getInventory(): Promise<InventoryResponse> {
    return request<InventoryResponse>('/api/inventory');
  },

  // Items have their own inventory; their orders live in the same purchase history and ship like Pokémon orders.
  async getItemInventory(): Promise<ItemInventoryEntry[]> {
    const result = await request<{ items: Array<{ item: { id: number; name: string }; quantity: number }> }>(
      '/api/items/inventory',
    );
    return result.items.map(({ item, quantity }) => ({ itemId: item.id, name: item.name, quantity }));
  },
};
