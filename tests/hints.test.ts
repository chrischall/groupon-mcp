import { describe, it, expect, beforeAll } from 'vitest';
import { expectMintHintContract, mintHintReport, type ListedTool } from '@chrischall/mcp-utils/test';
import { servedTools } from './registered-tools.js';

/**
 * Context-group hints (`_meta.mint`), read off the served tools/list. The
 * contract rules (domain, intent vocabulary, alias shape, canonical rules, a
 * hint on every tool but the healthcheck) are the shared kit's; the intent
 * table below is this repo's decision.
 */
const EXPECTED_BY_INTENT: Record<string, string[]> = {
  lookup: ['groupon_get_deal', 'groupon_list_categories', 'groupon_search_deals', 'groupon_view_cart'],
  change: ['groupon_clear_cart', 'groupon_purchase'],
};

let tools: ListedTool[];
const mintOf = (name: string) =>
  tools.find((t) => t.name === name)?._meta?.mint as { aliases?: string[]; subject?: string } | undefined;

beforeAll(async () => {
  tools = await servedTools();
});

describe('_meta.mint hints on tools/list', () => {
  it('meets the mcp-host hint contract, every tool in the food group', () => {
    expectMintHintContract(tools, { prefix: 'groupon', domain: 'food' });
  });

  it('declares the expected intent per tool', () => {
    const { byIntent } = mintHintReport(tools, { prefix: 'groupon' });
    const sorted = Object.fromEntries(Object.entries(byIntent).map(([k, v]) => [k, [...v].sort()]));
    expect(sorted).toEqual(EXPECTED_BY_INTENT);
  });

  it('leaves the mcp-utils healthcheck unhinted (it joins no group)', () => {
    expect(mintOf('groupon_healthcheck')).toBeUndefined();
  });

  it("declares no canonical read: nothing here answers a what's-new/due/on question", () => {
    // Groupon's surface is a public deal catalogue plus the signed-in cart:
    // none is a dated, per-person feed for a "what's new/due/on" ask.
    expect(mintHintReport(tools, { prefix: 'groupon' }).canonical).toEqual([]);
  });

  it('declares no subject: Groupon has no listable set of subjects', () => {
    for (const t of tools) expect(mintOf(t.name) ?? {}, t.name).not.toHaveProperty('subject');
  });

  it('search and cart carry the everyday words a person says', () => {
    expect(mintOf('groupon_search_deals')?.aliases).toEqual(expect.arrayContaining(['groupon', 'deals', 'coupons']));
    expect(mintOf('groupon_view_cart')?.aliases).toEqual(expect.arrayContaining(['cart']));
  });
});
