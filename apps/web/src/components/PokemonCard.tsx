import React, { useState } from "react";
import Link from "next/link";
import { SpriteImage } from "./SpriteImage";
import { pokemonArtworkUrl } from "../lib/artwork";
import { CatalogItem } from "../types/api";
import { TypeBadge, typeColor } from "./TypeBadge";
import { PokeballIcon, CheckIcon, CartIcon } from "./icons";
import { Button, cx, formatPokemonId, money } from "./ui";

interface PokemonCardProps {
  item: CatalogItem;
  onAddToCart: (item: CatalogItem, quantity: number) => void;
  inCartQuantity?: number;
  disabled?: boolean;
  /** Load the sprite eagerly; set for above-the-fold cards (LCP candidates). */
  eager?: boolean;
}

export function PokemonCard({ item, onAddToCart,  inCartQuantity = 0, disabled = false, eager = false }: PokemonCardProps) {
  const { pokemon, listing } = item;
  const [justAdded, setJustAdded] = useState(false);

  const isOutOfStock = listing.availableStock <= 0;
  const availableRemaining = Math.max(0, listing.availableStock - inCartQuantity);
  const bagIsFull = availableRemaining <= 0 || inCartQuantity >= 99;

  const handleAdd = () => {
    if (isOutOfStock || disabled || bagIsFull) return;
    onAddToCart(item, 1);
    setJustAdded(true);
    setTimeout(() => setJustAdded(false), 1200);
  };

  const stockTone = isOutOfStock ? "text-danger" : "text-ok";
  const primaryType = pokemon.types[0] ?? "normal";

  return (
    <article
      data-testid={`pokemon-card-${pokemon.id}`}
      className="group flex flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-card transition-shadow hover:shadow-pop"
    >
      {/* Sprite on a panel tinted by the primary type */}
      <div
        className="relative flex h-40 items-center justify-center"
        style={{ backgroundColor: `color-mix(in srgb, ${typeColor(primaryType)} 14%, var(--surface-2))` }}
      >
        <span className="absolute left-3 top-3 font-mono text-xs font-semibold tabular-nums text-fg-muted">
          {formatPokemonId(pokemon.id)}
        </span>
        {inCartQuantity > 0 && (
          <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-xs font-medium text-fg shadow-card">
            <CartIcon className="h-3 w-3" />
            <span className="font-mono tabular-nums">{inCartQuantity}</span> in cart
          </span>
        )}
        {pokemon.spriteUrl ? (
          <SpriteImage src={pokemonArtworkUrl(pokemon.spriteUrl)} size={144} eager={eager} className="h-full w-full" />
        ) : (
          <PokeballIcon className="h-12 w-12 text-fg-subtle" />
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div>
          <div className="flex items-start justify-between gap-3">
            <h3 data-testid={`pokemon-name-${pokemon.id}`} className="text-base font-semibold capitalize leading-snug">
              <Link data-testid={`pokemon-name-link-${pokemon.id}`} href={`/pokemon/${pokemon.id}`} className="hover:underline">{pokemon.name}</Link>
            </h3>
            <span data-testid={`pokemon-price-${pokemon.id}`} className="shrink-0 font-mono text-base font-semibold tabular-nums">
              {money(listing.price)}
            </span>
          </div>
          <div className="mt-2 flex flex-wrap gap-1.5">
            {pokemon.types.map((type) => (
              <TypeBadge key={type} type={type} />
            ))}
          </div>
        </div>

        <p className="flex items-center gap-2 text-sm">
          <span aria-hidden="true" className={cx("h-2 w-2 rounded-full bg-current", stockTone)} />
          <span data-testid={`pokemon-stock-${pokemon.id}`} className={cx("font-mono tabular-nums", stockTone)}>
            {isOutOfStock ? "Out of Stock" : "In stock"}
          </span>
        </p>

        <div className="mt-auto space-y-2 border-t border-line pt-3">
          <Button variant="primary" className="w-full" onClick={handleAdd}
            disabled={disabled || isOutOfStock || bagIsFull}
            data-testid={`pokemon-add-to-cart-${pokemon.id}`}>
            {bagIsFull ? (listing.availableStock ? "Max in cart" : "Out of stock") : justAdded ? <><CheckIcon className="h-4 w-4" />Added to cart</> : "Add to cart"}
          </Button>
          <Link data-testid={`pokemon-details-${pokemon.id}`} className="block py-2 text-center text-sm font-semibold hover:underline" href={`/pokemon/${pokemon.id}`}>View details</Link>
        </div>
      </div>
    </article>
  );
}
