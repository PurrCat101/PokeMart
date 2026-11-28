"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { WalletIcon } from "./icons";
import type { WalletData } from "../types/api";
import { cx, money } from "./ui";

/**
 * Header wallet control. The balance is private, so it is not on screen until the menu is opened,
 * and it is rendered only while open (nothing to read from the DOM or a screen share otherwise).
 */
export function WalletMenu({ wallet, onNavigate }: { wallet: WalletData | null; onNavigate: () => void }) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const close = () => {
    setOpen(false);
    onNavigate();
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label="Wallet"
        data-testid="wallet-menu-button"
        className={cx(
          "inline-flex h-11 w-11 items-center justify-center rounded-md border border-line text-sm font-medium transition-colors hover:bg-surface-2 sm:h-9 sm:w-9",
          open ? "bg-surface-2" : "bg-surface",
        )}
      >
        <WalletIcon className="h-4 w-4 text-ok" />
      </button>

      {open && (
        <div
          id={menuId}
          data-testid="wallet-menu"
          className="absolute right-0 top-full z-40 mt-2 w-64 rounded-lg border border-line bg-surface p-4 shadow-lg"
        >
          <p className="text-xs text-fg-muted">Balance</p>
          <p data-testid="wallet-balance" className="mt-1 font-mono text-2xl font-bold tabular-nums">
            {wallet ? money(wallet.balance) : "₽ ---"}
          </p>
          <div className="mt-4 grid grid-cols-2 gap-2">
            <Link
              href="/wallet"
              onClick={close}
              data-testid="wallet-menu-open"
              className="rounded-md border border-line px-3 py-2 text-center text-sm font-medium transition-colors hover:bg-surface-2"
            >
              My wallet
            </Link>
            <Link
              href="/wallet#top-up"
              onClick={close}
              data-testid="wallet-menu-topup"
              className="rounded-md bg-brand px-3 py-2 text-center text-sm font-semibold text-brand-fg transition-colors hover:opacity-90"
            >
              Top up
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
