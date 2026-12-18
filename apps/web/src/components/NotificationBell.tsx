"use client";

import React, { useCallback, useEffect, useState } from "react";
import { api } from "../lib/api";
import { NotificationItem } from "../types/api";
import { cx } from "./ui";

// In-app inbox (specs/13-notifications.md, section 9). The unread count is polled so a new event shows up without a
// reload. Read state lives on the server, so it is the same on every device.
const POLL_MS = 3000;
const PAGE_SIZE = 20;

function BellIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden="true">
      <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
      <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
    </svg>
  );
}

export function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const [items, setItems] = useState<NotificationItem[] | null>(null);
  const [totalCount, setTotalCount] = useState(0);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refreshCount = useCallback(async () => {
    try {
      const page = await api.getNotifications(1, 0);
      setUnreadCount(page.unreadCount);
    } catch {
      // Keep the last known count. The next poll tries again.
    }
  }, []);

  // Reload from the top, keeping as many entries as the user had already scrolled through.
  const loadList = useCallback(async (keep = PAGE_SIZE) => {
    try {
      const page = await api.getNotifications(Math.min(Math.max(keep, PAGE_SIZE), 100), 0);
      setItems(page.items);
      setTotalCount(page.totalCount);
      setUnreadCount(page.unreadCount);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load notifications.");
    }
  }, []);

  const loadMore = async () => {
    if (!items) return;
    setLoadingMore(true);
    try {
      const page = await api.getNotifications(PAGE_SIZE, items.length);
      setItems((current) => [...(current ?? []), ...page.items]);
      setTotalCount(page.totalCount);
      setUnreadCount(page.unreadCount);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load more notifications.");
    } finally {
      setLoadingMore(false);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- poll the unread count on mount; the fetch sets its own state
    void refreshCount();
    const timer = setInterval(() => void refreshCount(), POLL_MS);
    return () => clearInterval(timer);
  }, [refreshCount]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- load the list when the panel opens; the fetch sets its own state
    if (open) void loadList();
  }, [open, loadList]);

  const markOne = async (id: string) => {
    setBusy(true);
    try {
      await api.markNotificationRead(id);
      await loadList(items?.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update the notification.");
    } finally {
      setBusy(false);
    }
  };

  const markAll = async () => {
    setBusy(true);
    try {
      await api.markAllNotificationsRead();
      await loadList(items?.length);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update notifications.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        data-testid="notification-bell"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : "Notifications"}
        className="relative inline-flex h-11 w-11 items-center justify-center rounded-md border border-line bg-surface text-fg transition-colors hover:bg-surface-2 sm:h-9 sm:w-9"
      >
        <BellIcon className="h-5 w-5 sm:h-4 sm:w-4" />
        {unreadCount > 0 && (
          <span
            data-testid="notification-unread-count"
            className="absolute -right-1.5 -top-1.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-brand px-1 font-mono text-xs font-bold tabular-nums text-brand-fg"
          >
            {unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          data-testid="notification-panel"
          className="absolute right-0 top-12 z-40 w-[min(22rem,calc(100vw-2rem))] rounded-lg border border-line bg-surface shadow-lg"
        >
          <div className="flex items-center justify-between border-b border-line px-4 py-3">
            <h2 className="text-sm font-semibold">Notifications</h2>
            <button
              type="button"
              onClick={() => void markAll()}
              disabled={busy || unreadCount === 0}
              data-testid="notification-mark-all"
              className="text-xs font-medium text-brand-text hover:underline disabled:cursor-not-allowed disabled:text-fg-muted disabled:no-underline"
            >
              Mark all as read
            </button>
          </div>

          {error && (
            <p role="alert" className="border-b border-line bg-surface-2 px-4 py-2 text-xs text-fg">
              {error}
            </p>
          )}

          <ul className="max-h-96 divide-y divide-line overflow-y-auto">
            {items === null && !error && <li className="px-4 py-6 text-center text-sm text-fg-muted">Loading...</li>}
            {items !== null && items.length === 0 && (
              <li className="px-4 py-6 text-center text-sm text-fg-muted" data-testid="notification-empty">
                No notifications yet.
              </li>
            )}
            {items?.map((item) => {
              const unread = item.readAt === null;
              return (
                <li key={item.id} data-testid="notification-item" data-unread={unread ? "true" : "false"} className="flex gap-3 px-4 py-3">
                  <span
                    aria-hidden="true"
                    className={cx("mt-1.5 h-2 w-2 shrink-0 rounded-full", unread ? "bg-brand" : "bg-transparent")}
                  />
                  <div className="min-w-0 flex-1">
                    <p className={cx("text-sm", unread ? "font-semibold text-fg" : "font-medium text-fg-muted")}>{item.title}</p>
                    <p className="text-xs text-fg-muted">{item.body}</p>
                    <p className="mt-1 font-mono text-[11px] tabular-nums text-fg-muted">{new Date(item.createdAt).toLocaleString()}</p>
                  </div>
                  {unread && (
                    <button
                      type="button"
                      onClick={() => void markOne(item.id)}
                      disabled={busy}
                      data-testid="notification-mark-read"
                      className="self-start whitespace-nowrap text-xs font-medium text-brand-text hover:underline disabled:opacity-50"
                    >
                      Mark read
                    </button>
                  )}
                </li>
              );
            })}
            {items !== null && items.length < totalCount && (
              <li className="px-4 py-3 text-center">
                <button
                  type="button"
                  onClick={() => void loadMore()}
                  disabled={loadingMore}
                  data-testid="notification-load-more"
                  className="text-xs font-medium text-brand-text hover:underline disabled:opacity-50"
                >
                  {loadingMore ? "Loading..." : `Load more (${totalCount - items.length} left)`}
                </button>
              </li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
}
