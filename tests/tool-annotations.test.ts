import { describe, it, expect, beforeAll } from 'vitest';
import { annotationProblems, type ListedTool } from '@chrischall/mcp-utils/test';
import { servedTools } from './registered-tools.js';

/**
 * Fleet annotation rules (the shared kit: explicit readOnly/openWorld, a
 * boolean destructiveHint on every write, no destructive or non-idempotent
 * read), read off the served tools/list. Every tool here reaches groupon.com,
 * so the kit's default openWorldHint requirement applies to all of them.
 */
let tools: ListedTool[];

beforeAll(async () => {
  tools = await servedTools();
});

describe('every tool declares its annotations', () => {
  it('covers the full surface (guards against a registrar being dropped here)', () => {
    expect(tools).toHaveLength(7);
  });

  it('meets the fleet annotation rules', () => {
    expect(annotationProblems(tools)).toEqual([]);
  });

  it('sets openWorldHint: true on every tool (each one talks to groupon.com)', () => {
    expect(tools.filter((t) => t.annotations?.openWorldHint !== true).map((t) => t.name)).toEqual([]);
  });

  it('keeps both cart writes destructive (no tool here restores the prior cart)', () => {
    // groupon_clear_cart wipes every line, including ones added on groupon.com
    // itself; groupon_purchase may overwrite an existing line's quantity, and
    // the only way to take its line back out is clear_cart, which also wipes
    // everything else.
    for (const name of ['groupon_purchase', 'groupon_clear_cart']) {
      expect(tools.find((t) => t.name === name)?.annotations, name).toMatchObject({
        readOnlyHint: false,
        destructiveHint: true,
        openWorldHint: true,
      });
    }
  });
});
