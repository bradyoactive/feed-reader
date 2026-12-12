import { afterEach, describe, expect, it, vi } from 'vitest';
import { MinifluxBackend, minifluxLogin, toEntry } from './miniflux';
import { AuthError } from './types';

const config = { kind: 'miniflux' as const, url: 'https://rss.test/', auth: { type: 'token' as const, token: 'k' }, userId: 7 };

function mockFetch(handler: (url: URL, init: RequestInit) => unknown) {
  const fn = vi.fn(async (input: RequestInfo | URL, init: RequestInit = {}) => {
    const body = handler(new URL(String(input)), init);
    if (body instanceof Response) return body;
    return new Response(body === undefined ? null : JSON.stringify(body), { status: body === undefined ? 204 : 200 });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

afterEach(() => vi.unstubAllGlobals());

const entry = (id: number, published: string, extra = {}) => ({
  id,
  feed_id: 3,
  title: `T${id}`,
  url: `https://site.test/${id}`,
  content: '<p>Hello <b>world</b></p><img src="/pic.jpg">',
  published_at: published,
  status: 'unread' as const,
  starred: false,
  ...extra,
});

describe('miniflux', () => {
  it('sends the API key and returns the user id', async () => {
    const f = mockFetch(() => ({ id: 42 }));
    expect(await minifluxLogin('https://rss.test', { type: 'token', token: 'abc' })).toBe(42);
    const [url, init] = f.mock.calls[0];
    expect(String(url)).toBe('https://rss.test/v1/me');
    expect((init!.headers as Record<string, string>)['X-Auth-Token']).toBe('abc');
  });

  it('maps a 401 to AuthError', async () => {
    mockFetch(() => new Response('nope', { status: 401 }));
    await expect(minifluxLogin('https://rss.test', { type: 'token', token: 'x' })).rejects.toBeInstanceOf(AuthError);
  });

  it('converts entries to plain text and resolves the first image', () => {
    const e = toEntry(entry(1, '2026-11-11T10:00:00Z'));
    expect(e).toMatchObject({ id: '1', feedId: '3', summary: 'Hello world', imageUrl: 'https://site.test/pic.jpg', read: false });
  });

  it('prefers an image enclosure', () => {
    const e = toEntry(entry(1, '2026-11-11T10:00:00Z', { enclosures: [{ url: 'https://cdn.test/a.png', mime_type: 'image/png' }] }));
    expect(e.imageUrl).toBe('https://cdn.test/a.png');
  });

  /**
   * A fake Miniflux list endpoint: whole-second `before`/`after` on published_at, `before_entry_id`,
   * and a single sort column with no tie-breaker (ties come back in a different order on every request).
   */
  function fakeServer(all: ReturnType<typeof entry>[]) {
    const urls: URL[] = [];
    let request = 0;
    mockFetch((url) => {
      urls.push(url);
      const p = url.searchParams;
      const ms = (e: { published_at: string }) => Date.parse(e.published_at);
      const salt = request++;
      const list = all
        .filter((e) => !p.has('before') || ms(e) < Number(p.get('before')) * 1000)
        .filter((e) => !p.has('after') || ms(e) > Number(p.get('after')) * 1000)
        .filter((e) => !p.has('before_entry_id') || e.id < Number(p.get('before_entry_id')))
        .sort((a, b) => (p.get('order') === 'id' ? b.id - a.id : ms(b) - ms(a) || ((a.id * 7 + salt) % 11) - ((b.id * 7 + salt) % 11)));
      return { total: list.length, entries: list.slice(0, Number(p.get('limit'))) };
    });
    return urls;
  }

  async function pageAll(b: MinifluxBackend) {
    const q = { scope: { kind: 'category', id: '9' } as const, filter: 'unread' as const, feedIds: new Set<string>() };
    const pages: string[][] = [];
    let cursor: string | undefined;
    do {
      const page = await b.getEntries({ ...q, cursor });
      pages.push(page.entries.map((e) => e.id));
      cursor = page.nextCursor;
    } while (cursor && pages.length < 50);
    return pages;
  }

  const at = (sec: number, ms = 0) => new Date(Date.UTC(2026, 10, 11, 12, 0, 0) + sec * 1000 + ms).toISOString();

  it('pages newest first by date, skipping ids already shown in a second cut by the page boundary', async () => {
    // 45 entries a second apart, then 10 sharing one second: the first page ends inside it.
    const all = [...Array.from({ length: 45 }, (_, i) => entry(1000 + i, at(100 - i))), ...Array.from({ length: 10 }, (_, i) => entry(500 + i, at(50)))];
    const urls = fakeServer(all);
    const pages = await pageAll(new MinifluxBackend(config));
    expect(urls[0].pathname).toBe('/v1/entries');
    expect(urls[0].searchParams.get('order')).toBe('published_at');
    expect(urls[0].searchParams.get('status')).toBe('unread');
    expect(urls[0].searchParams.get('category_id')).toBe('9');
    expect(pages.map((p) => p.length)).toEqual([50, 5]);
    expect(new Set(pages.flat()).size).toBe(55);
  });

  it('catches up on a second holding more than a page, then carries on in date order', async () => {
    const all = [
      ...Array.from({ length: 30 }, (_, i) => entry(2000 + i, at(500 - i))), // newer, one per second
      ...Array.from({ length: 120 }, (_, i) => entry(1000 + i, at(200, (i * 7) % 1000))), // one busy second
      ...Array.from({ length: 5 }, (_, i) => entry(3000 + i, at(199, 500 + i))), // end of the second before it
      ...Array.from({ length: 30 }, (_, i) => entry(100 + i, at(100 - i))), // older
    ];
    const urls = fakeServer(all);
    const pages = await pageAll(new MinifluxBackend(config));
    const ids = pages.flat();
    expect(ids).toHaveLength(all.length);
    expect(new Set(ids).size).toBe(all.length);
    // Newest to oldest by the second (order within the busy second is the server's).
    const secondOf = (id: string) => Math.floor(Date.parse(all.find((e) => String(e.id) === id)!.published_at) / 1000);
    const seconds = ids.map(secondOf);
    expect(seconds).toEqual([...seconds].sort((a, b) => b - a));
    // The catch-up pages by id within that second.
    expect(urls.some((u) => u.searchParams.get('order') === 'id' && u.searchParams.has('after'))).toBe(true);
    expect(pages.every((p) => p.length > 0)).toBe(true);
  });

  it('uses the feed endpoint and starred flag', async () => {
    const urls: URL[] = [];
    mockFetch((url) => (urls.push(url), { total: 0, entries: [] }));
    await new MinifluxBackend(config).getEntries({ scope: { kind: 'feed', id: '5' }, filter: 'starred', feedIds: new Set() });
    expect(urls[0].pathname).toBe('/v1/feeds/5/entries');
    expect(urls[0].searchParams.get('starred')).toBe('true');
    expect(urls[0].searchParams.has('status')).toBe(false);
  });

  it('adds read and unread counters into totals', async () => {
    mockFetch(() => ({ reads: { '1': 10, '2': 3 }, unreads: { '1': 2, '3': 4 } }));
    expect(await new MinifluxBackend(config).getTotalCounts()).toEqual({ '1': 12, '2': 3, '3': 4 });
  });

  it('subscribes into a new category, then creates the feed', async () => {
    const calls: { path: string; method?: string; body?: unknown }[] = [];
    mockFetch((url, init) => {
      calls.push({ path: url.pathname, method: init.method, body: init.body && JSON.parse(String(init.body)) });
      return url.pathname === '/v1/categories' ? { id: 12, title: 'Blogs' } : { feed_id: 99 };
    });
    const id = await new MinifluxBackend(config).subscribe('https://blog.test/feed.xml', { newTitle: 'Blogs' });
    expect(id).toBe('99');
    expect(calls).toEqual([
      { path: '/v1/categories', method: 'POST', body: { title: 'Blogs' } },
      { path: '/v1/feeds', method: 'POST', body: { feed_url: 'https://blog.test/feed.xml', category_id: 12 } },
    ]);
  });

  it('shows Miniflux’s own error message, e.g. a duplicate feed', async () => {
    mockFetch(() => new Response(JSON.stringify({ error_message: 'This feed already exists.' }), { status: 400 }));
    await expect(new MinifluxBackend(config).subscribe('https://x.test/feed', { id: '1' })).rejects.toThrow('This feed already exists.');
  });

  it('reads icon ids from feeds and fetches icons as data URLs', async () => {
    const f = mockFetch((url) => {
      if (url.pathname === '/v1/feeds') return [{ id: 3, title: 'A', site_url: 'https://a.test', icon: { icon_id: 501 } }, { id: 4, title: 'B', site_url: 'https://b.test', icon: null }];
      return { id: 501, data: 'image/png;base64,AAAA', mime_type: 'image/png' };
    });
    const b = new MinifluxBackend(config);
    const feeds = await b.getFeeds();
    expect(feeds.map((x) => x.iconId)).toEqual(['501', undefined]);
    expect(await b.getFeedIcon('501')).toBe('data:image/png;base64,AAAA');
    expect(String(f.mock.calls[1][0])).toBe('https://rss.test/v1/icons/501');
  });

  it('reads feed addresses, and updates a feed with PUT', async () => {
    const calls: { path: string; method?: string; body?: unknown }[] = [];
    mockFetch((url, init) => {
      calls.push({ path: url.pathname, method: init.method, body: init.body && JSON.parse(String(init.body)) });
      if (url.pathname === '/v1/feeds') return [{ id: 3, title: 'A', site_url: 'https://a.test', feed_url: 'https://a.test/rss', category: { id: 1, title: 'C' } }];
      if (url.pathname === '/v1/categories') return { id: 12, title: 'Blogs' };
      return { id: 3 };
    });
    const b = new MinifluxBackend(config);
    const [feed] = await b.getFeeds();
    expect(feed.feedUrl).toBe('https://a.test/rss');
    await b.updateFeed(feed, { title: 'B', feedUrl: 'https://a.test/atom', siteUrl: 'https://b.test', category: { newTitle: 'Blogs' } });
    expect(calls.slice(1)).toEqual([
      { path: '/v1/categories', method: 'POST', body: { title: 'Blogs' } },
      { path: '/v1/feeds/3', method: 'PUT', body: { title: 'B', feed_url: 'https://a.test/atom', site_url: 'https://b.test', category_id: 12 } },
    ]);
  });

  it('reads when a feed was last checked, its error and whether it is paused', async () => {
    mockFetch(() => [
      { id: 1, title: 'Fine', site_url: '', feed_url: '', checked_at: '2026-12-01T10:00:00Z', parsing_error_count: 0, parsing_error_message: '' },
      { id: 2, title: 'Broken', site_url: '', feed_url: '', checked_at: '2026-12-01T10:00:00Z', parsing_error_count: 3, parsing_error_message: 'Status Code = 404' },
      { id: 3, title: 'Paused', site_url: '', feed_url: '', checked_at: '0001-01-01T00:00:00Z', disabled: true },
    ]);
    const [fine, broken, paused] = await new MinifluxBackend(config).getFeeds();
    expect(fine).not.toHaveProperty('error');
    expect(fine.checkedAt).toBe(Date.parse('2026-12-01T10:00:00Z'));
    expect(broken.error).toEqual({ count: 3, message: 'Status Code = 404' });
    expect(paused).toMatchObject({ paused: true });
    expect(paused).not.toHaveProperty('checkedAt');
  });

  it('reads a feed’s settings and sends only the changed ones under Miniflux’s names', async () => {
    const calls: { path: string; method?: string; body?: unknown }[] = [];
    mockFetch((url, init) => {
      calls.push({ path: url.pathname, method: init.method, body: init.body && JSON.parse(String(init.body)) });
      return { id: 3, crawler: true, disabled: false, blocklist_rules: 'ad', keeplist_rules: '', user_agent: '', username: 'u', password: 'p' };
    });
    const b = new MinifluxBackend(config);
    expect(await b.getFeedSettings('3')).toEqual({ crawler: true, paused: false, blocklistRules: 'ad', keeplistRules: '', userAgent: '', username: 'u', password: 'p' });
    await b.updateFeed({ id: '3', title: 'A', categoryId: '1' }, { settings: { paused: true, blocklistRules: '' } });
    expect(calls).toEqual([
      { path: '/v1/feeds/3', method: undefined, body: undefined },
      { path: '/v1/feeds/3', method: 'PUT', body: { disabled: true, blocklist_rules: '' } },
    ]);
  });

  it('refreshes a feed with PUT', async () => {
    const f = mockFetch(() => undefined);
    await new MinifluxBackend(config).refreshFeed('42');
    const [url, init] = f.mock.calls[0];
    expect(String(url)).toBe('https://rss.test/v1/feeds/42/refresh');
    expect(init!.method).toBe('PUT');
  });

  it('unsubscribes with DELETE', async () => {
    const f = mockFetch(() => undefined);
    await new MinifluxBackend(config).unsubscribe('42');
    expect(String(f.mock.calls[0][0])).toBe('https://rss.test/v1/feeds/42');
    expect(f.mock.calls[0][1]!.method).toBe('DELETE');
  });

  it('marks read in one request', async () => {
    const f = mockFetch(() => undefined);
    await new MinifluxBackend(config).setRead([toEntry(entry(1, '2026-11-11T10:00:00Z')), toEntry(entry(2, '2026-11-11T10:00:00Z'))], true);
    const [url, init] = f.mock.calls[0];
    expect(String(url)).toBe('https://rss.test/v1/entries');
    expect(init!.method).toBe('PUT');
    expect(JSON.parse(String(init!.body))).toEqual({ entry_ids: [1, 2], status: 'read' });
  });

  it('sets starred outright instead of toggling', async () => {
    const f = mockFetch(() => undefined);
    const e = toEntry(entry(1, '2026-11-11T10:00:00Z', { starred: true }));
    // Even when the local copy already says starred: the server may disagree.
    await new MinifluxBackend(config).setStarred(e, true);
    const [url, init] = f.mock.calls[0];
    expect(String(url)).toBe('https://rss.test/v1/entries');
    expect(init!.method).toBe('PUT');
    expect(JSON.parse(String(init!.body))).toEqual({ entry_ids: [1], starred: true });
  });

  it('marks many entries read in batches of 500', async () => {
    const f = mockFetch(() => undefined);
    const loaded = Array.from({ length: 600 }, (_, i) => toEntry(entry(i + 1, '2026-11-11T10:00:00Z')));
    await new MinifluxBackend(config).setRead(loaded, true);
    expect(f.mock.calls.map((c) => [String(c[0]), c[1]!.method])).toEqual([
      ['https://rss.test/v1/entries', 'PUT'],
      ['https://rss.test/v1/entries', 'PUT'],
    ]);
    const bodies = f.mock.calls.map((c) => JSON.parse(String(c[1]!.body)));
    expect(bodies.map((b) => [b.entry_ids.length, b.status])).toEqual([
      [500, 'read'],
      [100, 'read'],
    ]);
  });

  it('sends nothing when there are no entries to mark', async () => {
    const f = mockFetch(() => undefined);
    await new MinifluxBackend(config).setRead([], true);
    expect(f).not.toHaveBeenCalled();
  });
});

describe('miniflux changes', () => {
  const changed = (id: number, changedAt: string, extra = {}) => entry(id, '2026-01-01T00:00:00Z', { changed_at: changedAt, ...extra });

  it('starts from the newest change on the server', async () => {
    const f = mockFetch(() => ({ total: 1, entries: [changed(9, '2026-03-01T00:00:10Z')] }));
    const c = await new MinifluxBackend(config).getChanges({ since: null, has: () => false, limit: 5000 });
    expect(c).toEqual({ entries: [], removed: [], next: String(Date.parse('2026-03-01T00:00:10Z') / 1000) });
    const url = new URL(String(f.mock.calls[0][0]));
    expect(Object.fromEntries(url.searchParams)).toMatchObject({ order: 'changed_at', direction: 'desc', limit: '1' });
  });

  it('pages through changes newest first, and keeps the newest change as the next starting point', async () => {
    const since = 1_700_000_000;
    const first = Array.from({ length: 250 }, (_, i) => changed(1000 - i, new Date((since + 500 - i) * 1000).toISOString()));
    const f = mockFetch((url) =>
      url.searchParams.get('offset') === '0'
        ? { total: 252, entries: first }
        : { total: 252, entries: [changed(2, new Date(since * 1000).toISOString()), changed(1, new Date(since * 1000).toISOString(), { status: 'removed' })] },
    );
    const c = await new MinifluxBackend(config).getChanges({ since: String(since), has: () => true, limit: 5000 });
    expect(c.entries).toHaveLength(251);
    expect(c.removed).toEqual(['1']);
    expect(c.next).toBe(String(since + 500));
    const params = f.mock.calls.map(([u]) => Object.fromEntries(new URL(String(u)).searchParams));
    expect(params).toEqual([
      expect.objectContaining({ changed_after: String(since - 1), offset: '0', limit: '250' }),
      expect.objectContaining({ offset: '250' }),
    ]);
  });

  it('keeps the old starting point when nothing changed', async () => {
    mockFetch(() => ({ total: 0, entries: [] }));
    const c = await new MinifluxBackend(config).getChanges({ since: '123', has: () => true, limit: 5000 });
    expect(c).toEqual({ entries: [], removed: [], next: '123' });
  });

  it('starts a list at a time, including that second, with the page size asked for', async () => {
    const f = mockFetch(() => ({ total: 0, entries: [] }));
    await new MinifluxBackend(config).getEntries({ scope: { kind: 'all' }, filter: 'all', feedIds: new Set(), limit: 250, before: 1_700_000_000_500 });
    const params = new URL(String(f.mock.calls[0][0])).searchParams;
    expect(params.get('before')).toBe('1700000001');
    expect(params.get('limit')).toBe('250');
  });
});
