"use client";

import React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useApp } from "../../contexts/AppContext";
import { useStaffRole } from "../../lib/useStaffRole";
import { EmptyState, Skeleton, cx } from "../../components/ui";
import { UserIcon } from "../../components/icons";

// Back office shell (specs/18-back-office.md). Staff only: a customer sees "no access". The links depend on the role,
// and the BFF enforces it on every request regardless.
const LINKS = [
  { href: "/admin/promotions", label: "Promotions", testId: "admin-nav-promotions", roles: ["ADMIN", "MARKETING"] },
  { href: "/admin/coupon-runs", label: "Coupon runs", testId: "admin-nav-coupon-runs", roles: ["ADMIN", "MARKETING"] },
  { href: "/admin/claims", label: "Claims", testId: "admin-nav-claims", roles: ["ADMIN"] },
];

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  const { user, sessionReady, sessionUnavailable, openLogin } = useApp();
  const { role, loading } = useStaffRole(!!user);
  const pathname = usePathname();

  if (!sessionReady || (user && loading)) {
    return (
      <div data-testid="admin-loading" role="status" aria-label="Loading back office" className="space-y-4">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  if (!user && sessionUnavailable) return null;
  if (!user) {
    return (
      <EmptyState
        data-testid="admin-auth-required"
        icon={<UserIcon className="h-6 w-6" />}
        title="Sign in to the back office"
        description="Back office pages are for PokéMart staff."
        action={<button type="button" onClick={openLogin} className="underline">Sign in</button>}
      />
    );
  }
  if (!role) {
    return (
      <EmptyState
        data-testid="admin-forbidden"
        icon={<UserIcon className="h-6 w-6" />}
        title="No access"
        description="This account does not have a back office role."
        action={<Link href="/" className="underline">Back to the shop</Link>}
      />
    );
  }

  return (
    <div className="space-y-6" data-testid="admin-shell">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line pb-3">
        <h1 className="text-xl font-semibold">Back office</h1>
        <p className="text-sm text-fg-muted" data-testid="admin-role">{role}</p>
      </div>
      <nav aria-label="Back office" className="flex flex-wrap gap-4 text-sm">
        {LINKS.filter((link) => link.roles.includes(role)).map((link) => (
          <Link
            key={link.href}
            href={link.href}
            data-testid={link.testId}
            aria-current={pathname === link.href ? "page" : undefined}
            className={cx("pb-1 font-medium hover:underline", pathname === link.href && "border-b-2 border-brand")}
          >
            {link.label}
          </Link>
        ))}
      </nav>
      {children}
    </div>
  );
}
