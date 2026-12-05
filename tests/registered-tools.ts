import { listRegisteredTools, type ListedTool } from '@chrischall/mcp-utils/test';
import { client } from '../src/client.js';
import { webClient } from '../src/web-client.js';
import { registerHealthcheckTools } from '../src/tools/healthcheck.js';
import { registerDealTools } from '../src/tools/deals.js';
import { registerDetailTools } from '../src/tools/detail.js';
import { registerCartTools } from '../src/tools/cart.js';

/** The served tools/list (annotations, inputSchema and _meta included), registered exactly as src/index.ts does. */
export function servedTools(): Promise<ListedTool[]> {
  return listRegisteredTools([
    (server) => registerHealthcheckTools(server, client),
    (server) => registerDealTools(server, client),
    (server) => registerDetailTools(server, client),
    (server) => registerCartTools(server, webClient, client),
  ]);
}
