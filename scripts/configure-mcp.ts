import { createHash } from 'node:crypto';
import { configuration } from '../server/config';

const config = configuration();
const clientId = process.argv[2] ?? process.env.FINTRACK_CHATGPT_CLIENT_ID ?? '';
if (!config || !/^[a-f0-9-]{36}$/i.test(clientId) || !config.writeKey || !/^[a-f0-9]{64}$/.test(config.writeKey)) {
  throw new Error('Complete .env.local with the HTTPS origin, Supabase settings, OAuth client UUID (argument or FINTRACK_CHATGPT_CLIENT_ID) and a 64-character lowercase hexadecimal write key.');
}
const digest = createHash('sha256').update(config.writeKey).digest('hex');
console.log(`insert into fintrack_private.mcp_config(client_id,resource,write_key_hash)
values ('${clientId}', '${config.resource}', '${digest}')
on conflict (singleton) do update set client_id=excluded.client_id,
  resource=excluded.resource, write_key_hash=excluded.write_key_hash;`);
