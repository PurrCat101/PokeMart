"use client";

import { Membership } from "../../components/Commerce";
import React from "react";
import { useApp } from "../../contexts/AppContext";
import { Button, EmptyState, Skeleton } from "../../components/ui";
import { UserIcon } from "../../components/icons";

function Card({ title, children, ...rest }: { title: string; children: React.ReactNode } & React.HTMLAttributes<HTMLElement>) {
  return (
    <section className="rounded-lg border border-line bg-surface" {...rest}>
      <h2 className="border-b border-line px-5 py-3 text-sm font-semibold">{title}</h2>
      <div className="p-5">{children}</div>
    </section>
  );
}

export default function SettingsRoute() {
  const { user, sessionReady, sessionUnavailable, openLogin } = useApp();

  if (!sessionReady) {
    return (
      <div data-testid="settings-session-loading" role="status" aria-label="Loading settings" className="space-y-4">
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
        data-testid="settings-auth-required"
        icon={<UserIcon className="h-6 w-6" />}
        title="Sign in to see your settings"
        description="Security settings belong to your trainer account."
        action={
          <Button variant="primary" onClick={openLogin} data-testid="settings-sign-in">
            Sign in
          </Button>
        }
        className="mx-auto my-8 max-w-lg"
      />
    );
  }

  return (
    <div data-testid="settings-view" className="mx-auto max-w-2xl space-y-6">
      <h1 className="text-2xl font-bold tracking-tight">Settings</h1>

      <Card title="Security" data-testid="settings-security">
        <dl className="divide-y divide-line">
          <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:gap-4">
            <dt className="w-44 shrink-0 text-xs text-fg-subtle">Email</dt>
            <dd data-testid="settings-email" className="min-w-0 truncate text-sm select-all">
              {user.email}
            </dd>
          </div>
          <div className="flex flex-col gap-0.5 py-3 sm:flex-row sm:items-center sm:gap-4">
            <dt className="w-44 shrink-0 text-xs text-fg-subtle">Email verification</dt>
            <dd className="flex items-center gap-2 text-sm">
              <span data-testid="settings-email-verification" className="rounded-md bg-surface-2 px-2 py-0.5 text-xs font-medium text-fg-muted">
                Coming soon
              </span>
            </dd>
          </div>
        </dl>
      </Card>
      <Card title="Membership"><Membership /></Card>
    </div>
  );
}
