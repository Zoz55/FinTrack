import { createClient } from '@supabase/supabase-js';

export function configuration(env: Record<string, string | undefined> = process.env) {
  const origin = env.FINTRACK_ORIGIN?.replace(/\/$/, '') ||
    (env.VERCEL_PROJECT_PRODUCTION_URL ? 'https://' + env.VERCEL_PROJECT_PRODUCTION_URL : undefined);
  const project = env.VITE_SUPABASE_URL?.replace(/\/$/, '');
  const key = env.VITE_SUPABASE_PUBLISHABLE_KEY;
  if (!origin || !/^https:\/\/[a-z0-9.-]+$/.test(origin) || !project ||
      !/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(project) ||
      !key?.startsWith('sb_publishable_')) return null;
  return { origin, resource: origin + '/mcp', project, issuer: project + '/auth/v1',
    key, timeZone: env.FINTRACK_TIME_ZONE || 'Africa/Cairo',
    writeKey: env.FINTRACK_WRITE_KEY };
}
export type Config = NonNullable<ReturnType<typeof configuration>>;
export function permitted(claims: Record<string, unknown>, config: Config) {
  // Cryptographic/claim prefilter only. fintrack_read independently matches the
  // exact registered client and resource in the database before exposing data.
  return claims.iss === config.issuer && claims.aud === config.resource &&
    typeof claims.client_id === 'string' && !!claims.client_id && claims.fintrack_access === 'read' &&
    claims.role === 'authenticated' && claims.is_anonymous !== true &&
    typeof claims.sub === 'string' && !!claims.sub &&
    typeof claims.exp === 'number' && claims.exp > Date.now() / 1000;
}

// Never use a service role or accept an account ID. The Supabase Data API
// verifies this same project token independently and enforces owner RLS.
function scopedClient(config: Config, token: string) {
  return createClient(config.project, config.key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    global: { headers: { Authorization: 'Bearer ' + token } }
  });
}
export async function readAuthorized(config: Config, token: string) {
  const client = scopedClient(config, token);
  const { data } = await client.auth.getClaims(token);
  if (!data || !permitted(data.claims, config)) return null;
  // Never trust a client ID from the caller or from browser configuration.
  // The signed JWT and database registry together authorize this request.
  const result = await client.rpc('fintrack_read', { mcp_resource: config.resource });
  if (result.status === 401 || result.status === 403) return null;
  if (result.error || !result.data) throw new Error('Ledger unavailable');
  return result.data;
}
export type Change = (revision: number, args: {draft: object} | {confirmation: string}) => Promise<Record<string,unknown>>;
export function changeAuthorized(config: Config, token: string): Change {
  return async (revision, args) => {
    if (!config.writeKey || !/^[0-9a-f]{64}$/.test(config.writeKey)) throw new Error('FinTrack writes have not been configured.');
    const { data, error } = await scopedClient(config, token).rpc('fintrack_mcp_change', {
      server_key: config.writeKey, expected_revision: revision, ...args
    });
    if (error?.code === '42501') throw new Error('Enable ChatGPT changes in FinTrack under Backup & data.');
    if (error?.code === 'PT409') throw new Error('The preview expired, was replaced, or the ledger changed. Review the latest data before making a new preview.');
    if (error || !data) throw new Error('Change unconfirmed. Check FinTrack before retrying.');
    return data;
  };
}
export function metadata(config: Config) {
  return { resource: config.resource, authorization_servers: [config.issuer],
    scopes_supported: ['openid'], bearer_methods_supported: ['header'] };
}
