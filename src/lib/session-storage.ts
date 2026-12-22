type AuthStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

// Only Supabase's authentication state is stored, not financial ledger data.
// sessionStorage survives a refresh in the same browsing session without
// keeping a long-lived localStorage login on a shared device.
export function createTabAuthStorage(storageKey: string, getStorage = (): AuthStorage => window.sessionStorage) {
  const memory = new Map<string, string>();
  let storage: AuthStorage | undefined;
  try {
    storage = getStorage();
  } catch { /* restricted browser: keep authentication in memory */ }
  const adapter = {
    getItem(key: string): string | null {
      try { if (storage) return storage.getItem(key); } catch { storage = undefined; }
      return memory.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      try { if (storage) { storage.setItem(key, value); return; } } catch { storage = undefined; }
      memory.set(key, value);
    },
    removeItem(key: string) {
      try { storage?.removeItem(key); } catch { storage = undefined; }
      memory.delete(key);
    },
    clearSession() {
      // Clear only this project's SDK-managed keys, even if logout fails
      // because the network is unavailable.
      for (const key of [storageKey, storageKey + '-code-verifier', storageKey + '-user']) {
        adapter.removeItem(key);
      }
    }
  };
  return adapter;
}
