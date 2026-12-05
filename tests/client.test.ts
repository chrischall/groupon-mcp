import { describe, it, expect, vi } from 'vitest';
import { McpToolError } from '@chrischall/mcp-utils';
import { GrouponClient } from '../src/client.js';
import { BROWSE_DEAL_FEED_HASH, GET_DEAL_HASH, MAIN_NAVIGATION_HASH } from '../src/graphql-ops.js';

/** Build a Response-like object for the mocked fetch. */
function jsonRes(status: number, body: unknown, headers: Record<string, string> = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

/** A minimal, well-formed batched BrowseDealFeed response. */
function feedRes(cards: unknown[] = [{ id: 'deal-1', title: 'Test deal' }]) {
  return jsonRes(200, [{ data: { browseDealFeed: { cards, facets: [], pagination: {}, browseProps: {}, __typename: 'BrowseDealFeed' } } }]);
}

function makeClient(fetchImpl: typeof fetch, opts: Partial<ConstructorParameters<typeof GrouponClient>[0]> = {}) {
  return new GrouponClient({
    fetchImpl,
    now: () => 1_000_000,
    sleep: async () => {},
    ...opts,
  });
}

describe('GrouponClient', () => {
  it('POSTs a batched array carrying the persisted hash and query filter', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(feedRes());
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await client.browseDealFeed({ query: 'massage', division: 'new-york', limit: 10, offset: 0 });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://www.groupon.com/mobilenextapi/graphql');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
    expect(init.headers['apollographql-client-name']).toBe('mobilenextapi');

    const batch = JSON.parse(init.body);
    expect(Array.isArray(batch)).toBe(true);
    expect(batch).toHaveLength(1);
    const op = batch[0];
    expect(op.operationName).toBe('BrowseDealFeed');
    expect(op.extensions.persistedQuery.sha256Hash).toBe(BROWSE_DEAL_FEED_HASH);
    expect(op.variables.dealFeedParams.division).toBe('new-york');
    expect(op.variables.dealFeedParams.filters).toEqual([
      { key: 'query', subKey: null, value: { static: 'massage' } },
    ]);
  });

  it('omits the query filter for a plain browse (no query)', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(feedRes());
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await client.browseDealFeed({ division: 'chicago', limit: 5, offset: 0 });

    const batch = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(batch[0].variables.dealFeedParams.filters).toEqual([]);
  });

  it('parses browseDealFeed out of element[0].data', async () => {
    const cards = [{ id: 'a' }, { id: 'b' }];
    const fetchImpl = vi.fn().mockResolvedValue(feedRes(cards));
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    const feed = await client.browseDealFeed({ division: 'syracuse', limit: 2, offset: 0 });
    expect(feed.cards).toEqual(cards);
  });

  it('maps PersistedQueryNotFound to an actionable McpToolError', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonRes(200, [{ errors: [{ message: 'PersistedQueryNotFound' }] }]));
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await expect(client.browseDealFeed({ division: 'new-york', limit: 10, offset: 0 })).rejects.toThrow(
      /re-captured|persisted query is stale/i,
    );
  });

  it('rejects a non-JSON 2xx (bot/challenge interstitial) rather than parsing blind', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response('<!doctype html><html>Access denied</html>', { status: 200 }));
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await expect(client.browseDealFeed({ division: 'new-york', limit: 10, offset: 0 })).rejects.toThrow(
      /non-JSON|interstitial/i,
    );
  });

  it('surfaces the body on non-2xx HTTP errors', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response('Bad Request', { status: 400 }));
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    const err = await client.browseDealFeed({ division: 'new-york', limit: 10, offset: 0 }).catch((e) => e);
    expect(err).toBeInstanceOf(McpToolError);
    expect(String(err.message)).toBe('Groupon GraphQL error 400 for POST /mobilenextapi/graphql: Bad Request');
    expect(err.hint).toMatch(/persisted-query hash/);
    // A 400 is not a transient status — no retry.
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('retries once on 429, honoring Retry-After', async () => {
    const sleep = vi.fn(async () => {});
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(jsonRes(429, {}, { 'Retry-After': '3' }))
      .mockResolvedValueOnce(feedRes());
    const client = makeClient(fetchImpl as unknown as typeof fetch, { sleep });
    const feed = await client.browseDealFeed({ division: 'new-york', limit: 10, offset: 0 });
    expect(feed.cards).toBeDefined();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep).toHaveBeenCalledWith(3000);
  });

  it('gives the Retry-After retry a FRESH timeout signal (the first may have fired while sleeping)', async () => {
    // The 30s timeout clock starts before the first fetch; sleeping up to 30s
    // for Retry-After and then reusing that signal aborts the retry at once.
    const signals: AbortSignal[] = [];
    const fetchImpl = vi.fn(async (_url: string, init: RequestInit) => {
      signals.push(init.signal as AbortSignal);
      return signals.length === 1 ? jsonRes(429, {}, { 'Retry-After': '30' }) : feedRes();
    });
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await client.browseDealFeed({ division: 'new-york', limit: 10, offset: 0 });
    expect(signals).toHaveLength(2);
    expect(signals[0]).toBeInstanceOf(AbortSignal);
    expect(signals[1]).toBeInstanceOf(AbortSignal);
    expect(signals[1]).not.toBe(signals[0]);
  });

  it('maps a request timeout to an actionable McpToolError, not a raw TimeoutError', async () => {
    vi.useFakeTimers();
    try {
      // A fetch that never answers until its signal aborts — only the 30s
      // per-attempt timeout can end it.
      const fetchImpl = vi.fn(
        (_url: string, init: RequestInit) =>
          new Promise<Response>((_resolve, reject) => {
            init.signal?.addEventListener('abort', () =>
              reject(new DOMException('The operation was aborted.', 'AbortError')),
            );
          }),
      );
      const client = makeClient(fetchImpl as unknown as typeof fetch);
      const pending = client.browseDealFeed({ division: 'new-york', limit: 10, offset: 0 }).catch((e) => e);
      await vi.advanceTimersByTimeAsync(29_999);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      const err = await pending;
      expect(err).toBeInstanceOf(McpToolError);
      expect(String(err.message)).toBe('Groupon GraphQL request timed out after 30s.');
      // A timeout is not retried.
      expect(fetchImpl).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('bounds a body that stalls after the headers with the same timeout', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi.fn(async () => {
        const body = new ReadableStream<Uint8Array>({ start() {} }); // never enqueues or closes
        return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
      });
      const client = makeClient(fetchImpl as unknown as typeof fetch);
      const pending = client.browseDealFeed({ division: 'new-york', limit: 10, offset: 0 }).catch((e) => e);
      await vi.advanceTimersByTimeAsync(30_000);
      const err = await pending;
      expect(err).toBeInstanceOf(McpToolError);
      expect(String(err.message)).toMatch(/timed out after 30s/);
    } finally {
      vi.useRealTimers();
    }
  });

  it('honours Retry-After in real time with fake timers (sleeps 3s, then replays)', async () => {
    vi.useFakeTimers();
    try {
      const fetchImpl = vi
        .fn()
        .mockResolvedValueOnce(jsonRes(429, {}, { 'Retry-After': '3' }))
        .mockResolvedValueOnce(feedRes());
      // No injected sleep: the default timer-based sleep runs under fake timers.
      const client = new GrouponClient({ fetchImpl: fetchImpl as unknown as typeof fetch, now: () => 1_000_000 });
      const pending = client.browseDealFeed({ division: 'new-york', limit: 10, offset: 0 });
      await vi.advanceTimersByTimeAsync(2_999);
      expect(fetchImpl).toHaveBeenCalledTimes(1);
      await vi.advanceTimersByTimeAsync(1);
      await expect(pending).resolves.toMatchObject({ cards: expect.any(Array) });
      expect(fetchImpl).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it('falls back to a 1s delay when Retry-After is missing', async () => {
    const sleep = vi.fn(async () => {});
    const fetchImpl = vi.fn().mockResolvedValueOnce(jsonRes(503, {})).mockResolvedValueOnce(feedRes());
    const client = makeClient(fetchImpl as unknown as typeof fetch, { sleep });
    await client.browseDealFeed({ division: 'new-york', limit: 10, offset: 0 });
    expect(sleep).toHaveBeenCalledWith(1000);
  });

  it('surfaces a 429 still failing after the retry as a rate limit', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => jsonRes(429, {}));
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await expect(client.browseDealFeed({ division: 'new-york', limit: 10, offset: 0 })).rejects.toThrow(
      'Groupon GraphQL rate limit: still receiving 429 after a retry.',
    );
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('surfaces a rate limit still failing after the retry', async () => {
    const sleep = vi.fn(async (_ms: number) => {});
    const fetchImpl = vi
      .fn()
      .mockImplementation(async () => jsonRes(503, {}, { 'Retry-After': '9999' }));
    const client = makeClient(fetchImpl as unknown as typeof fetch, { sleep });
    await expect(client.browseDealFeed({ division: 'new-york', limit: 10, offset: 0 })).rejects.toThrow(
      /rate limit/i,
    );
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(sleep.mock.calls[0]![0]).toBeLessThanOrEqual(30_000);
  });

  it('caches identical requests within the TTL', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => feedRes());
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await client.browseDealFeed({ query: 'spa', division: 'new-york', limit: 10, offset: 0 });
    await client.browseDealFeed({ query: 'spa', division: 'new-york', limit: 10, offset: 0 });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('keys the cache by op args (different offset misses)', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => feedRes());
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await client.browseDealFeed({ query: 'spa', division: 'new-york', limit: 10, offset: 0 });
    await client.browseDealFeed({ query: 'spa', division: 'new-york', limit: 10, offset: 10 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does not cache when TTL is 0', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => feedRes());
    const client = makeClient(fetchImpl as unknown as typeof fetch, { cacheTtlMs: 0 });
    await client.browseDealFeed({ division: 'new-york', limit: 10, offset: 0 });
    await client.browseDealFeed({ division: 'new-york', limit: 10, offset: 0 });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });
});

/** A minimal, well-formed batched getDeal response. */
function dealRes(deal: unknown = { title: 'Test deal', __typename: 'Deal' }) {
  return jsonRes(200, [{ data: { getDeal: deal } }]);
}

/** A minimal, well-formed batched GetMainNavigation response. */
function navRes(data: unknown = { navigation: [], __typename: 'Navigation' }) {
  return jsonRes(200, [{ data }]);
}

describe('GrouponClient.getDeal', () => {
  it('POSTs a batched array carrying the getDeal hash and variable shape', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(dealRes());
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await client.getDeal({ dealId: 'enset-productions-and-ventures-3' });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe('https://www.groupon.com/mobilenextapi/graphql');
    expect(init.method).toBe('POST');
    expect(new Headers(init.headers).get('content-type')).toBe('application/json');
    expect(init.headers['apollographql-client-name']).toBe('mobilenextapi');

    const batch = JSON.parse(init.body);
    expect(Array.isArray(batch)).toBe(true);
    expect(batch).toHaveLength(1);
    const op = batch[0];
    expect(op.operationName).toBe('getDeal');
    expect(op.extensions.persistedQuery.sha256Hash).toBe(GET_DEAL_HASH);
    expect(op.variables).toEqual({
      dealId: 'enset-productions-and-ventures-3',
      optionId: null,
      adSafe: false,
      includeGeoBreadcrumbs: true,
      useFinePrintV3: true,
    });
  });

  it('passes optionId through when supplied', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(dealRes());
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await client.getDeal({ dealId: 'slug', optionId: 'opt-9' });
    const batch = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(batch[0].variables.optionId).toBe('opt-9');
  });

  it('parses getDeal out of element[0].data', async () => {
    const deal = { title: 'Spa Day', merchant: { name: 'Serenity' } };
    const fetchImpl = vi.fn().mockResolvedValue(dealRes(deal));
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    const result = await client.getDeal({ dealId: 'slug' });
    expect(result).toEqual(deal);
  });

  it('throws an actionable error when the deal is missing', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonRes(200, [{ data: {} }]));
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await expect(client.getDeal({ dealId: 'slug' })).rejects.toThrow(/no deal|dealId/i);
  });

  it('maps PersistedQueryNotFound to an actionable McpToolError', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(jsonRes(200, [{ errors: [{ message: 'PersistedQueryNotFound' }] }]));
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await expect(client.getDeal({ dealId: 'slug' })).rejects.toThrow(
      /re-captured|persisted query is stale/i,
    );
  });

  it('caches identical getDeal requests within the TTL', async () => {
    const fetchImpl = vi.fn().mockImplementation(async () => dealRes());
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await client.getDeal({ dealId: 'slug' });
    await client.getDeal({ dealId: 'slug' });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('GrouponClient.getMainNavigation', () => {
  it('POSTs a batched array carrying the GetMainNavigation hash and variables', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(navRes());
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await client.getMainNavigation();

    const batch = JSON.parse(fetchImpl.mock.calls[0][1].body);
    expect(batch).toHaveLength(1);
    const op = batch[0];
    expect(op.operationName).toBe('GetMainNavigation');
    expect(op.extensions.persistedQuery.sha256Hash).toBe(MAIN_NAVIGATION_HASH);
    expect(op.variables).toEqual({ includeChildren: true, maxDepthLevel: 3 });
  });

  it('parses the nav payload out of element[0].data', async () => {
    const data = { navigation: [{ title: 'Food & Drink', url: '/food' }] };
    const fetchImpl = vi.fn().mockResolvedValue(navRes(data));
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    const nav = await client.getMainNavigation();
    expect(nav).toEqual(data);
  });

  it('throws an actionable error when the payload is missing', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonRes(200, [{}]));
    const client = makeClient(fetchImpl as unknown as typeof fetch);
    await expect(client.getMainNavigation()).rejects.toThrow(/no navigation/i);
  });
});
