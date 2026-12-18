/**
 * The catalog stores PokeAPI's pixel sprite (`.../sprites/pokemon/25.png`). PokeAPI also serves
 * painted official artwork for the same Pokédex number under `other/official-artwork/`, which looks
 * far better at card size. Derive that URL here so the database and API contract stay unchanged.
 * Anything that does not match the sprite pattern is returned as it was.
 */
const POKEMON_SPRITE = /\/sprites\/pokemon\/(\d+)\.png$/;

export const ARTWORK_PATH = "/official-artwork/";

export function pokemonArtworkUrl(spriteUrl: string): string {
  return spriteUrl.replace(POKEMON_SPRITE, `/sprites/pokemon/other${ARTWORK_PATH}$1.png`);
}
