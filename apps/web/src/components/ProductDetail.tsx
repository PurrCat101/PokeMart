"use client";
import { useEffect, useState } from "react";
import Link from "next/link";
import { api, ApiError } from "../lib/api";
import type { CatalogItem, ItemCatalogItem } from "../types/api";
import { verificationTitle } from "../lib/cart";
import { useApp } from "../contexts/AppContext";
import { Button, Skeleton, money, titleCase } from "./ui";
import { SpriteImage } from "./SpriteImage";
import { pokemonArtworkUrl } from "../lib/artwork";
import { TypeBadge } from "./TypeBadge";
import { QuantityStepper } from "./QuantityStepper";

type Species = {
  height: number;
  weight: number;
  abilities: { ability: { name: string }; is_hidden: boolean }[];
  stats: { base_stat: number; stat: { name: string } }[];
  flavor?: string;
};
export default function ProductDetail(props: {
  kind: "pokemon" | "item";
  id: number;
}) {
  const { purchaseVersion } = useApp();
  return (
    <Detail
      key={[props.kind, props.id, purchaseVersion].join("-")}
      {...props}
    />
  );
}
function Detail({ kind, id }: { kind: "pokemon" | "item"; id: number }) {
  const { addLine, buyNow, cartQuantityMap, user, kyc, startVerification, openLogin } = useApp();
  const [product, setProduct] = useState<CatalogItem | ItemCatalogItem>();
  const [species, setSpecies] = useState<Species>();
  const [wanted, setQuantity] = useState(1);
  const [error, setError] = useState<"missing" | "unavailable">();
  const [speciesError, setSpeciesError] = useState(false);
  useEffect(() => {
    let live = true;
    const load =
      kind === "pokemon" ? api.getPokemonDetail(id) : api.getItemDetail(id);
    load
      .then((p) => {
        if (live) setProduct(p);
      })
      .catch((e) => {
        if (live)
          setError(
            e instanceof ApiError && e.status === 404
              ? "missing"
              : "unavailable",
          );
      });
    return () => {
      live = false;
    };
  }, [kind, id]);
  useEffect(() => {
    if (kind !== "pokemon" || !product) return;
    let live = true;
    const controller = new AbortController();
    const options = {
      signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
      credentials: "omit" as const,
      referrerPolicy: "no-referrer" as const,
    };
    fetch(`https://pokeapi.co/api/v2/pokemon/${id}`, options)
      .then((r) => {
        if (!r.ok) throw Error();
        return r.json();
      })
      .then(async (p) => {
        if (
          !Number.isFinite(p.height) ||
          !Number.isFinite(p.weight) ||
          !Array.isArray(p.abilities) ||
          !Array.isArray(p.stats) ||
          p.abilities.some(
            (a: Species["abilities"][number]) =>
              typeof a?.ability?.name !== "string",
          ) ||
          p.stats.some(
            (s: Species["stats"][number]) =>
              typeof s?.stat?.name !== "string" ||
              !Number.isFinite(s.base_stat),
          )
        )
          throw Error();
        let flavor = "";
        try {
          const s = await fetch(
            `https://pokeapi.co/api/v2/pokemon-species/${id}`,
            options,
          ).then((r) => (r.ok ? r.json() : null));
          flavor =
            s?.flavor_text_entries
              ?.find(
                (x: { language: { name: string } }) => x.language.name === "en",
              )
              ?.flavor_text?.replace(/[\n\f]/g, " ") ?? "";
        } catch { /* Measurements remain useful without the species text. */ }
        if (live)
          setSpecies({
            height: p.height,
            weight: p.weight,
            abilities: p.abilities,
            stats: p.stats,
            flavor,
          });
      })
      .catch(() => {
        if (live) setSpeciesError(true);
      });
    return () => {
      live = false;
      controller.abort();
    };
  }, [kind, id, product]);
  if (error)
    return (
      <div className="mx-auto max-w-4xl p-6">
        <Link data-testid="product-back" href="/" className="underline">
          Back to catalog
        </Link>
        <p data-testid={error === "missing" ? "product-not-found" : "product-error"} role="alert" className="mt-6">
          {error === "missing" ? "Product not found" : "Could not load product"}
        </p>
        {error !== "missing" && (
          <Button data-testid="product-retry" onClick={() => window.location.reload()}>Try again</Button>
        )}
      </div>
    );
  if (!product)
    return (
      <div data-testid="product-loading" className="mx-auto max-w-4xl space-y-4 p-6">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-80 w-full" />
      </div>
    );
  const pokemon = "pokemon" in product ? product : undefined;
  const item = !pokemon ? (product as ItemCatalogItem) : undefined;
  const name = pokemon?.pokemon.name ?? item?.name ?? "";
  const price = pokemon?.listing.price ?? item?.price ?? 0;
  const stock = pokemon?.listing.availableStock ?? item?.stock ?? 0;
  const inCart = cartQuantityMap.get(`${kind}-${id}`) ?? 0;
  const max = Math.max(0, Math.min(99, stock) - inCart);
  const quantity = Math.min(max, wanted);
  const level = pokemon?.listing.requiredKycLevel ?? item?.requiredKycLevel;
  const needsVerification = level && !(kyc?.status === "ACTIVE" && kyc.level >= level);
  const pending = kyc?.status === "PENDING_REVIEW";
  const cartItem = pokemon
    ? { kind: "pokemon" as const, item: pokemon, quantity }
    : { kind: "item" as const, item: item!, quantity };
  return (
    <div
      className="mx-auto max-w-5xl space-y-6 p-4 sm:p-8"
      data-testid="product-detail"
    >
      <Link data-testid="product-back" href="/" className="text-sm text-fg-muted underline">
        ← Back to catalog
      </Link>
      <div className="grid gap-8 rounded-xl border border-line bg-surface p-5 shadow-card md:grid-cols-2 md:p-8">
        <div data-testid="product-image" className="flex min-h-72 items-center justify-center rounded-lg bg-surface-2 p-5">
          {pokemon?.pokemon.spriteUrl ? (
            <SpriteImage src={pokemonArtworkUrl(pokemon.pokemon.spriteUrl)} size={288} />
          ) : item?.spriteUrl ? (
            <SpriteImage src={item.spriteUrl} size={288} />
          ) : (
            <div className="text-8xl">✦</div>
          )}
        </div>
        <section className="space-y-5">
          <p data-testid={pokemon ? "product-number" : "product-category"} className="font-mono text-sm text-fg-muted">
            {kind === "pokemon"
              ? `#${String(id).padStart(3, "0")}`
              : item?.category
                ? titleCase(item.category)
                : "Item"}
          </p>
          <h1 data-testid="product-name" className="text-3xl font-bold capitalize">{titleCase(name)}</h1>
          {pokemon && (
            <div className="flex gap-2">
              {pokemon.pokemon.types.map((t) => (
                <span key={t} data-testid={`product-type-${t}`}><TypeBadge type={t} /></span>
              ))}
            </div>
          )}
          <p data-testid="product-price" className="font-mono text-2xl font-semibold">{money(price)}</p>
          <p data-testid="product-stock">
            {stock > 0 ? `${stock} in stock` : `Out of stock`}
          </p>
          {stock > 0 && needsVerification && level ? (
            <div data-testid="product-verification" className="border-l-2 border-line-strong pl-3 text-sm text-fg-muted">
              {pending ? "Verification is under review. You can save this product in your cart." : (
                <>
                  <p>{verificationTitle(level)} required to buy this product.</p>
                  {!user ? <button data-testid="product-sign-in" className="mt-1 font-medium text-fg underline" onClick={openLogin}>Sign in to check eligibility</button>
                    : kyc ? <button data-testid="product-verify" className="mt-1 font-medium text-fg underline" onClick={startVerification}>Verify your account</button>
                    : <p>Verification status is temporarily unavailable.</p>}
                </>
              )}
            </div>
          ) : null}
          {inCart > 0 && <p data-testid="product-in-cart">{inCart} in cart</p>}
          {max > 0 && (
            <>
              <div className="flex items-center justify-between">
                <label htmlFor="product-quantity">Quantity</label>
                <QuantityStepper
                  value={quantity}
                  max={max}
                  onChange={setQuantity}
                  name={name}
                  inputId="product-quantity"
                  inputTestId="product-quantity"
                  decreaseTestId="product-quantity-decrease"
                  increaseTestId="product-quantity-increase"
                />
              </div>
              <div className="flex flex-wrap gap-3">
                <Button
                  variant="primary"
                  data-testid="product-add"
                  onClick={() => addLine(cartItem)}
                >
                  Add to cart
                </Button>
                <Button
                  variant="secondary"
                  data-testid={kind + "-buy-now-" + id}
                  onClick={() => buyNow(cartItem)}
                >
                  Buy now
                </Button>
              </div>
            </>
          )}
        </section>
      </div>
      {kind === "pokemon" && (
        <section
          data-testid="product-pokedex"
          className="space-y-4 rounded-xl border border-line bg-surface p-5"
          aria-label="Pokémon information"
        >
          <h2 className="text-xl font-semibold">Pokédex information</h2>
          {speciesError ? (
            <p data-testid="pokedex-error" className="text-fg-muted">
              PokéAPI information is temporarily unavailable.
            </p>
          ) : !species ? (
            <div data-testid="pokedex-loading"><Skeleton className="h-16 w-full" /></div>
          ) : (
            <>
              <p data-testid="pokedex-description">{species.flavor || "Pokédex description unavailable."}</p>
              <p>
                Height <span data-testid="pokedex-height">{species.height / 10} m</span> · Weight <span data-testid="pokedex-weight">{species.weight / 10} kg</span>
              </p>
              <p>
                Abilities{" "}
                {species.abilities.map((a, index) => (
                  <span key={a.ability.name}>{index > 0 && ", "}<span data-testid={`pokedex-ability-${a.ability.name}`}>{titleCase(a.ability.name)}{a.is_hidden && " (hidden)"}</span></span>
                ))}
              </p>
              <dl className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                {species.stats.map((s) => (
                  <div className="border-t border-line py-3" key={s.stat.name}>
                    <dt className="text-sm text-fg-muted">{titleCase(s.stat.name)}</dt>
                    <dd data-testid={`pokedex-stat-${s.stat.name}`} className="font-mono text-lg font-semibold">{s.base_stat}</dd>
                  </div>
                ))}
              </dl>
            </>
          )}
        </section>
      )}
    </div>
  );
}
