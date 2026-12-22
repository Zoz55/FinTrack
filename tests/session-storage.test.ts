import { expect, test } from 'bun:test';
import { createTabAuthStorage } from '../src/lib/session-storage';

const key = 'fintrack-auth-project';
function storage() {
  const data = new Map<string, string>();
  return {
    getItem: (name: string) => data.get(name) ?? null,
    setItem: (name: string, value: string) => { data.set(name, value); },
    removeItem: (name: string) => { data.delete(name); }
  };
}

test('refresh restores SDK session in the same tab, not a separate tab', () => {
  const tab = storage();
  createTabAuthStorage(key, () => tab).setItem(key, 'test-session');
  expect(createTabAuthStorage(key, () => tab).getItem(key)).toBe('test-session');
  expect(createTabAuthStorage(key, () => storage()).getItem(key)).toBeNull();
});

test('sign out clears this project session without touching other storage', () => {
  const tab = storage();
  const adapter = createTabAuthStorage(key, () => tab);
  for (const name of [key, key + '-code-verifier', key + '-user', 'unrelated']) adapter.setItem(name, 'test');
  adapter.clearSession();
  const restored = createTabAuthStorage(key, () => tab);
  for (const name of [key, key + '-code-verifier', key + '-user']) expect(restored.getItem(name)).toBeNull();
  expect(restored.getItem('unrelated')).toBe('test');
});

test('blocked browser storage falls back to per-page memory', () => {
  const blocked = () => { throw new Error('Storage blocked'); };
  const adapter = createTabAuthStorage(key, blocked);
  adapter.setItem(key, 'test-session');
  expect(adapter.getItem(key)).toBe('test-session');
  expect(createTabAuthStorage(key, blocked).getItem(key)).toBeNull();
  adapter.clearSession();
  expect(adapter.getItem(key)).toBeNull();
});

test('Supabase SDK restores the existing session through a new client without a sign-in call', async () => {
  const { createClient } = await import('@supabase/supabase-js');
  const tab = storage();
  const original = createTabAuthStorage(key, () => tab);
  const expires_at = Math.floor(Date.now() / 1000) + 3600;
  original.setItem(key, JSON.stringify({
    access_token: 'synthetic-token', refresh_token: 'synthetic-refresh', expires_at,
    expires_in: 3600, token_type: 'bearer',
    user: { id: 'synthetic-user', aud: 'authenticated', role: 'authenticated',
      app_metadata: {}, user_metadata: {}, created_at: '2026-12-22T12:00:00Z' }
  }));
  const client = createClient('https://example.supabase.co', 'sb_publishable_test', {
    auth: { persistSession: true, storage: createTabAuthStorage(key, () => tab), storageKey: key,
      autoRefreshToken: false, detectSessionInUrl: false },
    global: { fetch: Object.assign(async () => { throw new Error('Network access was not expected'); }, { preconnect: () => {} }) }
  });
  const { data, error } = await client.auth.getSession();
  expect(error).toBeNull();
  expect(data.session?.access_token).toBe('synthetic-token');
  expect(data.session?.user.id).toBe('synthetic-user');
});
