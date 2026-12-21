import { configuration } from '../server/config.js';
import { handleMcp } from '../server/mcp.js';

export default {
  fetch(request: Request) {
    const config = configuration();
    return config ? handleMcp(request, config) : new Response('MCP configuration missing', { status: 503 });
  }
};
