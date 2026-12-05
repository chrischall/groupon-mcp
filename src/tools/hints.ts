import { mintMeta } from '@chrischall/mcp-utils/mint';

/**
 * Context-group hints, published on each tool as `_meta.mint` (the mcp-host
 * context-groups contract; types and builder from `@chrischall/mcp-utils/mint`).
 *
 * Every tool here is in the `food` group. None is canonical: Groupon's surface
 * is a public deal catalogue plus the signed-in cart, and neither is a dated,
 * per-person feed that answers a "what's new / due / on" ask. Groupon also has
 * no listable set of subjects (children, properties, accounts), so no tool
 * declares `subject`.
 */
export const foodMeta = mintMeta('food');

/** What people say when they want a deal. */
export const DEAL_ALIASES = ['groupon', 'deals', 'coupons', 'discounts', 'offers', 'vouchers'];
/** What people say about the cart. */
export const CART_ALIASES = ['cart', 'shopping cart', 'basket'];
