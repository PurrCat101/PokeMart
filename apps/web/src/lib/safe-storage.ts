// Browser storage can be full, or blocked so that even reading `window.localStorage` throws.
export type StorageKind = 'local' | 'session';
export type KeyValueStore = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

/** A store that touches `window` only when used, so every failure happens inside the caller's `try`. */
export function browserStorage(kind: StorageKind): KeyValueStore {
  const target = () => window[`${kind}Storage`];
  return {
    getItem: (key) => target().getItem(key),
    setItem: (key, value) => target().setItem(key, value),
    removeItem: (key) => target().removeItem(key),
  };
}

export function readStored(kind: StorageKind, key: string): { ok: boolean; value: string | null } {
  try {
    return { ok: true, value: browserStorage(kind).getItem(key) };
  } catch {
    return { ok: false, value: null };
  }
}

export function writeStored(kind: StorageKind, key: string, value: string): boolean {
  try {
    browserStorage(kind).setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

export function removeStored(kind: StorageKind, key: string): boolean {
  try {
    browserStorage(kind).removeItem(key);
    return true;
  } catch {
    return false;
  }
}
