import { AppError, asRecord } from './shared.js';

// Inbox item as the client sees it. The internal row has the same fields, so this only checks the shape.
export function mapNotification(value: unknown) {
  const item = asRecord(value);
  if (
    typeof item.id !== 'string' ||
    typeof item.type !== 'string' ||
    typeof item.title !== 'string' ||
    typeof item.body !== 'string' ||
    typeof item.createdAt !== 'string'
  ) {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid notification');
  }
  return {
    id: item.id,
    type: item.type,
    title: item.title,
    body: item.body,
    referenceId: item.referenceId,
    itemCount: typeof item.itemCount === 'number' ? item.itemCount : 1,
    createdAt: item.createdAt,
    readAt: typeof item.readAt === 'string' ? item.readAt : null,
  };
}

export function mapNotificationPage(value: unknown) {
  const page = asRecord(value);
  if (
    typeof page.count !== 'number' ||
    typeof page.unreadCount !== 'number' ||
    typeof page.limit !== 'number' ||
    typeof page.offset !== 'number' ||
    !Array.isArray(page.results)
  ) {
    throw new AppError(503, 'DEPENDENCY_UNAVAILABLE', 'PokéMart API returned an invalid notification page');
  }
  // Same shape as the purchase history page (totalCount, page, items), plus unreadCount.
  return {
    totalCount: page.count,
    unreadCount: page.unreadCount,
    page: { limit: page.limit, offset: page.offset },
    items: page.results.map(mapNotification),
  };
}
