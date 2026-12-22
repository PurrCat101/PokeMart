import { sessionApi } from './http-client';
export {
  ApiError,
  errorReference,
  hasAccessToken,
  clearToken,
  refreshSession,
  onSignedOutElsewhere,
  request,
} from './http-client';
import { catalogApi } from './catalog-api';
import { walletApi } from './wallet-api';
import { ordersApi } from './orders-api';
import { notificationsApi } from './notifications-api';
export const api = { ...sessionApi, ...catalogApi, ...walletApi, ...ordersApi, ...notificationsApi };
