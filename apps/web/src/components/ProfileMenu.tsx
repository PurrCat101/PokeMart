"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { AuthUser, KycStatus } from "../types/api";
import { UserIcon } from "./icons";
import { useStaffRole } from "../lib/useStaffRole";
import { Button, cx } from "./ui";

/** The verification level the shop enforces. A rejected account reads as level 0; a pending one keeps its level. */
function effectiveLevel(kyc: KycStatus | null): 0 | 1 | 2 {
  if (!kyc || kyc.status === "REJECTED") return 0;
  return kyc.level;
}

interface ProfileMenuProps {
  user: AuthUser;
  kyc: KycStatus | null;
  onNavigate: () => void;
  onStartVerification: () => void;
  onLogout: () => void;
}

/** Header account control: who is signed in, the verification level, and the account links. */
export function ProfileMenu({ user, kyc, onNavigate, onStartVerification, onLogout }: ProfileMenuProps) {
  const [open, setOpen] = useState(false);
  const { role: staffRole } = useStaffRole(true);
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
  const canVerify = !!kyc && (kyc.status === "REJECTED" || (kyc.status === "ACTIVE" && kyc.level === 0));
  const linkClass = "block rounded-md px-3 py-2 text-sm font-medium text-fg transition-colors hover:bg-surface-2";

  return (
    <div ref={rootRef} className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        aria-label="Account menu"
        data-testid="profile-menu-button"
        className={cx(
          "inline-flex h-11 w-11 items-center justify-center rounded-md border border-line text-fg transition-colors hover:bg-surface-2 sm:h-9 sm:w-9",
          open ? "bg-surface-2" : "bg-surface",
        )}
      >
        <UserIcon className="h-4 w-4" />
      </button>

      {open && (
        <div
          id={menuId}
          data-testid="profile-menu"
          className="absolute right-0 top-full z-40 mt-2 w-72 overflow-hidden rounded-lg border border-line bg-surface shadow-lg"
        >
          <div className="space-y-3 border-b border-line bg-surface-2 p-4">
            <p data-testid="profile-menu-email" className="truncate text-sm font-semibold select-all">
              {user.email}
            </p>
            <p className="text-xs text-fg-muted">
              Verification level:{" "}
              <span data-testid="profile-menu-level" className="font-mono font-semibold tabular-nums text-fg">
                {kyc ? effectiveLevel(kyc) : "–"}
              </span>
            </p>
            <div className="flex flex-wrap gap-2">
              <Link
                href="/wallet#top-up"
                onClick={close}
                data-testid="profile-menu-topup"
                className="inline-flex rounded-md border border-brand px-3 py-1.5 text-sm font-medium text-brand-text transition-colors hover:bg-brand-soft"
              >
                Top up
              </Link>
              {canVerify && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => {
                    setOpen(false);
                    onStartVerification();
                  }}
                  data-testid="profile-menu-verify"
                >
                  Verify now
                </Button>
              )}
            </div>
          </div>

          <nav aria-label="Account" className="space-y-0.5 p-2">
            <Link href="/account" onClick={close} data-testid="profile-menu-account" className={linkClass}>
              My Account
            </Link>
            <Link href="/orders" onClick={close} data-testid="profile-menu-purchases" className={linkClass}>
              My Purchases
            </Link>
            <Link href="/settings" onClick={close} data-testid="profile-menu-settings" className={linkClass}>
              Settings
            </Link>
            {staffRole && (
              <Link href="/admin/promotions" onClick={close} data-testid="profile-menu-back-office" className={linkClass}>
                Back office
              </Link>
            )}
          </nav>

          <div className="border-t border-line p-2">
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onLogout();
              }}
              data-testid="sign-out"
              className="block w-full rounded-md px-3 py-2 text-left text-sm font-medium text-danger transition-colors hover:bg-surface-2"
            >
              Sign out
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
