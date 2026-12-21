import { configuration, metadata } from '../server/config.js';

export function GET() {
  const config = configuration();
  return config ? Response.json(metadata(config), { headers: { 'Access-Control-Allow-Origin': '*', 'Cache-Control': 'no-store' } })
    : new Response('MCP configuration missing', { status: 503 });
}
