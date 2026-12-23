// Request validation and response mapping of the public API, grouped by resource under ./contracts/.
export { AppError, validUuid, asRecord, type JsonRecord } from './contracts/shared.js';
export { pageParams, positivePathId } from './contracts/request.js';
export { mapAuthUser, mapLogin, mapRefresh, mapAccountInfo } from './contracts/auth-mappers.js';
export {
  mapPokemon,
  mapCatalog,
  mapItem,
  mapItemPage,
  mapItemCategories,
  mapItemInventory,
  mapInventory,
} from './contracts/catalog-mappers.js';
export { mapWallet, mapTopUp, mapPaymentMethod, mapPaymentMethodList } from './contracts/wallet-mappers.js';
export { validateTopUp, validatePaymentMethod } from './contracts/wallet-validation.js';
export { mapKyc } from './contracts/kyc-mappers.js';
export { validateKycSubmission } from './contracts/kyc-validation.js';
export { mapPurchase, mapShipment, mapPurchasePage, mapCheckout } from './contracts/purchase-mappers.js';
export { validatePurchase, validateCheckout } from './contracts/purchase-validation.js';
export { mapNotification, mapNotificationPage } from './contracts/notification-mappers.js';
