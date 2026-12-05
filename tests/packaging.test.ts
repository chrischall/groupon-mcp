// Publish-time invariants (plugin.json `mcpServers`, .mcp.json launching
// `npx -y groupon-mcp`, server.json description/schema, manifest schema) and
// the release-please version-carrying files — the shared /test kit checks.
import { describe, it, expect } from 'vitest';
import { join } from 'node:path';
import { checkPackaging, checkReleaseFiles } from '@chrischall/mcp-utils/test';

const root = join(import.meta.dirname, '..');

describe('packaging', () => {
  it('meets the fleet packaging invariants', () => {
    expect(checkPackaging({ root })).toEqual([]);
  });

  it('registers every version-carrying file with release-please', () => {
    expect(checkReleaseFiles({ root, versionFiles: ['src/version.ts'] })).toEqual([]);
  });
});
