import type { Page } from '@playwright/test';

export type StorageFault = 'full' | 'blocked' | 'undeletable';

/**
 * Makes browser storage fail for keys that start with `prefix`, the way a full or blocked store does.
 * Call before the first navigation, then switch the fault on and off with `setStorageFault`.
 */
export async function installStorageFaults(page: Page, prefix: string): Promise<void> {
  await page.addInitScript((keyPrefix) => {
    const { getItem, setItem, removeItem } = Storage.prototype;
    // The switch lives in window.name so that it survives a reload.
    const hit = (key: string, ...faults: string[]) =>
      key.startsWith(keyPrefix) && faults.includes(window.name);
    Storage.prototype.getItem = function (key) {
      if (hit(key, 'blocked')) throw new DOMException('Storage is blocked', 'SecurityError');
      return getItem.call(this, key);
    };
    Storage.prototype.setItem = function (key, value) {
      if (hit(key, 'blocked')) throw new DOMException('Storage is blocked', 'SecurityError');
      if (hit(key, 'full')) throw new DOMException('Storage is full', 'QuotaExceededError');
      setItem.call(this, key, value);
    };
    Storage.prototype.removeItem = function (key) {
      if (hit(key, 'blocked', 'undeletable')) throw new DOMException('Storage is blocked', 'SecurityError');
      removeItem.call(this, key);
    };
  }, prefix);
}

export async function setStorageFault(page: Page, fault: StorageFault | 'none'): Promise<void> {
  await page.evaluate((value) => {
    window.name = value === 'none' ? '' : value;
  }, fault);
}
