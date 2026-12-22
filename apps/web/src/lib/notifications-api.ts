import type { NotificationsPageResponse } from '../types/api';
import { request } from './http-client';
export const notificationsApi = {
  async getNotifications(limit = 10, offset = 0): Promise<NotificationsPageResponse> {
    return request<NotificationsPageResponse>(`/api/notifications?limit=${limit}&offset=${offset}`);
  },

  async markNotificationRead(notificationId: string): Promise<void> {
    await request<void>(`/api/notifications/${encodeURIComponent(notificationId)}/read`, { method: 'POST' });
  },

  async markAllNotificationsRead(): Promise<void> {
    await request<void>('/api/notifications/read-all', { method: 'POST' });
  },
};
