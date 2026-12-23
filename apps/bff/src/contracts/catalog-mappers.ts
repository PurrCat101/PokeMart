import { AppError, asRecord } from './shared.js';

export function mapPokemon(value: unknown) {
  const pokemon = asRecord(value);
  if (
    typeof pokemon.id !== 'number' ||
    typeof pokemon.name !== 'string' ||
    !Array.isArray(pokemon.types) ||
    typeof pokemon.price !== 'number' ||
    typeof pokemon.stock !== 'number'
  ) {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid catalog response');
  }
  return {
    pokemon: { id: pokemon.id, name: pokemon.name, types: pokemon.types, spriteUrl: pokemon.spriteUrl },
    listing: {
      price: pokemon.price,
      availableStock: pokemon.stock,
      ...(typeof pokemon.requiredKycLevel === 'number' ? { requiredKycLevel: pokemon.requiredKycLevel } : {}),
    },
  };
}

export function mapCatalog(value: unknown) {
  const page = asRecord(value);
  if (
    typeof page.count !== 'number' ||
    typeof page.limit !== 'number' ||
    typeof page.offset !== 'number' ||
    !Array.isArray(page.results)
  ) {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid catalog page');
  }
  return {
    totalCount: page.count,
    page: { limit: page.limit, offset: page.offset },
    items: page.results.map(mapPokemon),
  };
}

export function mapItem(value: unknown) {
  const item = asRecord(value);
  if (
    typeof item.id !== 'number' ||
    typeof item.name !== 'string' ||
    typeof item.price !== 'number' ||
    typeof item.stock !== 'number' ||
    typeof item.requiredKycLevel !== 'number'
  )
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid item');
  return {
    item: {
      id: item.id,
      name: item.name,
      category: (item.category as string | null) ?? null,
      spriteUrl: (item.spriteUrl as string | null) ?? null,
    },
    listing: { price: item.price, availableStock: item.stock, requiredKycLevel: item.requiredKycLevel },
  };
}

export function mapItemPage(value: unknown) {
  const page = asRecord(value);
  if (
    typeof page.count !== 'number' ||
    typeof page.limit !== 'number' ||
    typeof page.offset !== 'number' ||
    !Array.isArray(page.results)
  )
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid item page');
  return {
    totalCount: page.count,
    page: { limit: page.limit, offset: page.offset },
    items: page.results.map(mapItem),
  };
}

export function mapItemCategories(value: unknown) {
  const body = asRecord(value);
  if (!Array.isArray(body.categories) || body.categories.some((c) => typeof c !== 'string'))
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned invalid item categories');
  return { categories: body.categories };
}

export function mapItemInventory(value: unknown) {
  const inventory = asRecord(value);
  if (!Array.isArray(inventory.results))
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid item inventory');
  return {
    items: inventory.results.map((value) => {
      const item = asRecord(value);
      if (
        typeof item.itemId !== 'number' ||
        typeof item.name !== 'string' ||
        typeof item.quantity !== 'number'
      ) {
        throw new AppError(
          503,
          'DEPENDENCY_UNAVAILABLE',
          'PokéMart API returned an invalid item inventory entry',
        );
      }
      return { item: { id: item.itemId, name: item.name }, quantity: item.quantity };
    }),
  };
}

export function mapInventory(value: unknown) {
  const inventory = asRecord(value);
  if (!Array.isArray(inventory.results))
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid inventory');
  return {
    items: inventory.results.map((value) => {
      const item = asRecord(value);
      if (
        typeof item.pokemonId !== 'number' ||
        typeof item.name !== 'string' ||
        typeof item.quantity !== 'number'
      ) {
        throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid inventory item');
      }
      return { pokemon: { id: item.pokemonId, name: item.name }, quantity: item.quantity };
    }),
  };
}
