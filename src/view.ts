import { createViewKit } from '@chrischall/mcp-utils';

/**
 * The rungs this server honours (`@chrischall/mcp-utils`' `view` vocabulary;
 * `chrischall/workflows` `docs/fleet-conventions.md`, "Response shape").
 *
 * A GROUNDED repo: `compact` is the default, and every read tool passes its
 * hand-written projection to `viewResponse`, so the compact rung is NOT then
 * media-stripped: its field choices were made WITH knowledge of the API.
 *
 * No `raw` rung: `full` already returns the untouched upstream payload.
 */
export const GRP_VIEWS = ['compact', 'full'] as const;

export const { viewArg, viewResponse } = createViewKit(GRP_VIEWS, {
  note: 'compact returns the slim projection; "full" returns Groupon\'s whole records.',
  label: 'groupon-mcp',
});
