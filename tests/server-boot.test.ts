import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkManifestRoster, defineServerBootSuite, listBundleTools, type ListedTool } from '@chrischall/mcp-utils/test';

// End-to-end boot guard: the npm bin boots with node_modules, and the .mcpb
// bundle boots WITHOUT them. The cart tools register with no credential
// (deferred config): the cookie/fetchproxy tree is a lazy import reached only
// on the first cart CALL, so tools/list succeeds with no session.
const root = join(import.meta.dirname, '..');

defineServerBootSuite({
  root,
  minTools: 7,
  mustInclude: [
    'groupon_healthcheck',
    'groupon_search_deals',
    'groupon_get_deal',
    'groupon_list_categories',
    'groupon_view_cart',
    'groupon_purchase',
    'groupon_clear_cart',
  ],
  blankEnv: ['GROUPON_SESSION_COOKIE'],
});

describe('bundle tools/list', () => {
  let tools: ListedTool[];
  beforeAll(async () => {
    tools = await listBundleTools({ root });
  }, 120_000);

  it('keeps the search tool\'s division description', () => {
    expect(tools.find((t) => t.name === 'groupon_search_deals')?.inputSchema).toMatchObject({
      properties: { division: { description: 'Groupon city slug, e.g. new-york, chicago, syracuse.' } },
    });
  });

  it('manifest.json lists every registered tool (fleet-audit #487)', () => {
    expect(checkManifestRoster({ root, registered: tools })).toEqual([]);
  });

  it('manifest.json wires the optional session cookie as a sensitive, optional user_config', () => {
    const manifest = JSON.parse(readFileSync(join(root, 'manifest.json'), 'utf8')) as {
      user_config?: Record<string, { sensitive?: boolean; required?: boolean }>;
      server: { mcp_config: { env?: Record<string, string> } };
    };
    const env = manifest.server.mcp_config.env ?? {};
    const ref = /^\$\{user_config\.(\w+)\}$/.exec(env.GROUPON_SESSION_COOKIE ?? '')?.[1];
    expect(ref, 'GROUPON_SESSION_COOKIE maps to a user_config key').toBeDefined();
    expect(manifest.user_config?.[ref!]).toMatchObject({ sensitive: true, required: false });
  });
});
