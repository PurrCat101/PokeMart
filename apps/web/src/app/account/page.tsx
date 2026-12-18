"use client";

import React from "react";
import { MemberDashboard } from "../../components/MemberDashboard";
import { useApp } from "../../contexts/AppContext";
import { Button, EmptyState, Skeleton } from "../../components/ui";
import { UserIcon } from "../../components/icons";

export default function AccountRoute() {
  const { user, sessionReady, sessionUnavailable, openLogin } = useApp();

  if (!sessionReady) {
    return (
      <div data-testid="account-session-loading" role="status" aria-label="Loading account" className="space-y-4">
        <Skeleton className="h-8 w-40" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }

  // The app could not check the saved sign-in; the banner above says so. Do not claim the user is signed out.
  if (!user && sessionUnavailable) return null;

  if (!user) {
    return (
      <EmptyState
        data-testid="account-auth-required"
        icon={<UserIcon className="h-6 w-6" />}
        title="Sign in to see your account"
        description="Your tier, points, coupons and claims belong to your trainer account."
        action={
          <Button variant="primary" onClick={openLogin} data-testid="account-sign-in">
            Sign in
          </Button>
        }
        className="mx-auto my-8 max-w-lg"
      />
    );
  }

  return (
    <div data-testid="account-view" className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">My Account</h1>
      <MemberDashboard />
    </div>
  );
}
