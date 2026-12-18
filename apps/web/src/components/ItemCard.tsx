import { useState } from "react";
import Link from "next/link";
import { SpriteImage } from "./SpriteImage";
import { ItemCatalogItem } from "../types/api";
import { BackpackIcon, CartIcon, CheckIcon } from "./icons";
import { Button, cx, money, titleCase } from "./ui";
import { useApp } from "../contexts/AppContext";

interface ItemCardProps {
  item: ItemCatalogItem;
  onAddToCart: (item: ItemCatalogItem, quantity: number) => void;
  inCartQuantity?: number;
  /** Load the sprite eagerly; set for above-the-fold cards (LCP candidates). */
  eager?: boolean;
}

export function ItemCard({ item, onAddToCart,  inCartQuantity = 0, eager = false }: ItemCardProps) {
  const [justAdded, setJustAdded] = useState(false);

  const outOfStock = item.stock <= 0;
  const { kyc } = useApp();
  const showAdvanced = item.requiredKycLevel === 2 && !outOfStock &&
    !(kyc?.status === "ACTIVE" && kyc.level === 2);
  const availableRemaining = Math.max(0, item.stock - inCartQuantity);
  const bagIsFull = availableRemaining <= 0 || inCartQuantity >= 99;
  const stockTone = outOfStock ? "text-danger" : item.stock < 5 ? "text-warn" : "text-ok";
  const displayName = item.name.replaceAll("-", " ");

  const handleAdd = () => {
    if (outOfStock || bagIsFull) return;
    onAddToCart(item, 1);
    setJustAdded(true);
    setTimeout(() => setJustAdded(false), 1200);
  };

  return (
    <article
      data-testid={`item-card-${item.id}`}
      className="group flex flex-col overflow-hidden rounded-xl border border-line bg-surface shadow-card transition-shadow hover:shadow-pop"
    >
      <div className="relative flex h-40 items-center justify-center bg-surface-2">
        <span className="absolute left-3 top-3 font-mono text-xs font-semibold tabular-nums text-fg-muted">
          ITEM {String(item.id).padStart(4, "0")}
        </span>
        {inCartQuantity > 0 && (
          <span className="absolute right-3 top-3 inline-flex items-center gap-1 rounded-full bg-surface px-2 py-0.5 text-xs font-medium text-fg shadow-card">
            <CartIcon className="h-3 w-3" />
            <span className="font-mono tabular-nums">{inCartQuantity}</span> in cart
          </span>
        )}
        {item.spriteUrl ? (
          <SpriteImage src={item.spriteUrl} size={96} eager={eager} className="h-full w-full" />
        ) : (
          <BackpackIcon className="h-10 w-10 text-fg-subtle" />
        )}
      </div>

      <div className="flex flex-1 flex-col gap-3 p-4">
        <div>
          <div className="flex items-start justify-between gap-3">
            <h3 data-testid={`item-name-${item.id}`} className="text-base font-semibold capitalize leading-snug">
                <Link data-testid={`item-name-link-${item.id}`} href={`/items/${item.id}`} className="hover:underline">{displayName}</Link>
            </h3>
            <span data-testid={`item-price-${item.id}`} className="shrink-0 font-mono text-base font-semibold tabular-nums">
              {money(item.price)}
            </span>
          </div>
          <p className="mt-1 text-sm text-fg-muted">{item.category ? titleCase(item.category) : "Uncategorized"}</p>
        </div>

        <div className="flex items-center justify-between gap-2 text-sm">
          <p className="flex items-center gap-2">
            <span aria-hidden="true" className={cx("h-2 w-2 rounded-full bg-current", stockTone)} />
            <span data-testid={`item-stock-${item.id}`} className={cx("font-mono tabular-nums", stockTone)}>
              {outOfStock ? "Out of stock" : "In stock"}
            </span>
          </p>
          {showAdvanced && <span data-testid={`item-kyc-${item.id}`} className="text-xs text-fg-muted">Advanced verification required</span>}
        </div>

        <div className="mt-auto space-y-2 border-t border-line pt-3">
          <Button variant="primary" className="w-full" onClick={handleAdd}
            disabled={outOfStock || bagIsFull}
            data-testid={`item-add-to-cart-${item.id}`}>
            {bagIsFull ? (item.stock ? "Max in cart" : "Out of stock") : justAdded ? <><CheckIcon className="h-4 w-4" />Added to cart</> : "Add to cart"}
          </Button>
          <Link data-testid={`item-details-${item.id}`} className="block py-2 text-center text-sm font-semibold hover:underline" href={`/items/${item.id}`}>View details</Link>
        </div>
      </div>
    </article>
  );
}
