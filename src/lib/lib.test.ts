import { afterEach, describe, expect, it } from 'vitest';
import type { Entry } from '../api/types';
import { chunks, tally } from './collections';
import { dayLabel, groupByDay, timeAgo } from './dates';
import { parseArticle, safeUrl } from './html';
import { parseHash, routeHash, scopeExists, setRouteNames, slugify } from './route';
import { nextScope } from './scopes';

const at = (y: number, m: number, d: number, h = 12) => new Date(y, m - 1, d, h).getTime();
const entry = (id: string, published: number): Entry => ({
  id,
  feedId: 'f',
  title: id,
  url: '',
  summary: '',
  published,
  read: false,
  starred: false,
});

describe('groupByDay', () => {
  const now = at(2026, 11, 11, 15);

  it('groups by local day, newest first, with friendly labels', () => {
    const groups = groupByDay(
      [entry('old', at(2026, 10, 1)), entry('y', at(2026, 11, 10, 9)), entry('t2', at(2026, 11, 11, 8)), entry('t1', at(2026, 11, 11, 14))],
      now,
    );
    expect(groups.map((g) => g.label)).toEqual(['Today', 'Yesterday', expect.any(String)]);
    expect(groups[0].entries.map((e) => e.id)).toEqual(['t1', 't2']);
  });

  it('uses the weekday within a week', () => {
    const monday = new Date(2026, 10, 9);
    monday.setHours(0, 0, 0, 0);
    expect(dayLabel(monday.getTime(), now).label).toBe(new Intl.DateTimeFormat(undefined, { weekday: 'long' }).format(monday));
  });
});

describe('html helpers', () => {
  it('strips markup and scripts', () => {
    expect(parseArticle({ html: '<p>Hi&nbsp;<b>there</b></p><script>alert(1)</script>' }).summary).toBe('Hi there');
  });

  it('skips tiny tracking images and resolves relative URLs', () => {
    const html = '<img src="https://t.test/pixel.gif" width="1" height="1"><img src="img/a.jpg">';
    expect(parseArticle({ html, url: 'https://site.test/post/' }).imageUrl).toBe('https://site.test/post/img/a.jpg');
  });

  it('finds an image inside <noscript> (lazy-loading markup)', () => {
    const html = '<img data-lazy="x"><noscript><img src="https://site.test/real.jpg"></noscript><p>Text</p>';
    expect(parseArticle({ html })).toMatchObject({ imageUrl: 'https://site.test/real.jpg', summary: 'Text' });
  });

  it('prefers an attached image, and fills in a missing title and unsafe link', () => {
    const a = parseArticle({ html: '<img src="https://site.test/in.jpg">', url: 'javascript:alert(1)', image: 'https://site.test/att.jpg' });
    expect(a).toMatchObject({ title: '(untitled)', url: '', imageUrl: 'https://site.test/att.jpg' });
  });

  it('only allows http(s) URLs', () => {
    expect(safeUrl('javascript:alert(1)')).toBeUndefined();
    expect(safeUrl('https://ok.test/x')).toBe('https://ok.test/x');
  });
});

describe('routes', () => {
  afterEach(() => setRouteNames(null, null));

  const cats = [
    { id: 'user/-/label/Tech News', title: 'Tech News' },
    { id: '7', title: 'Café & Cooking' },
  ];
  const feeds = [
    { id: '12', title: 'Kernel Weekly' },
    { id: '3', title: 'Notes' },
    { id: '20', title: 'Notes' },
  ];

  it('uses category and feed names, and resolves them back to ids', () => {
    setRouteNames(cats, feeds);
    expect(routeHash({ kind: 'category', id: 'user/-/label/Tech News' }, 'starred')).toBe('#/category/tech-news?filter=starred');
    expect(routeHash({ kind: 'category', id: '7' }, 'unread')).toBe('#/category/cafe-cooking');
    expect(routeHash({ kind: 'feed', id: '12' }, 'all')).toBe('#/feed/kernel-weekly?filter=all');
    expect(parseHash('#/category/tech-news?filter=starred')).toEqual({
      page: 'reader',
      scope: { kind: 'category', id: 'user/-/label/Tech News' },
      filter: 'starred',
      ready: true,
      details: false,
    });
    expect(parseHash('#/feed/kernel-weekly').scope).toEqual({ kind: 'feed', id: '12' });
  });

  it('numbers feeds that share a title, in a stable order', () => {
    setRouteNames(cats, [...feeds].reverse());
    expect(routeHash({ kind: 'feed', id: '3' }, 'unread')).toBe('#/feed/notes');
    expect(routeHash({ kind: 'feed', id: '20' }, 'unread')).toBe('#/feed/notes-2');
    expect(parseHash('#/feed/notes-2').scope).toEqual({ kind: 'feed', id: '20' });
  });

  it('opens a feed’s details at <name>/details', () => {
    setRouteNames(cats, feeds);
    expect(routeHash({ kind: 'feed', id: '12' }, 'all', true)).toBe('#/feed/kernel-weekly/details?filter=all');
    expect(routeHash({ kind: 'category', id: '7' }, 'unread', true)).toBe('#/category/cafe-cooking');
    expect(parseHash('#/feed/kernel-weekly/details?filter=all')).toMatchObject({ scope: { kind: 'feed', id: '12' }, filter: 'all', details: true });
    expect(parseHash('#/category/cafe-cooking/details')).toMatchObject({ details: false });
    // A feed that is itself named "details".
    setRouteNames(cats, [{ id: '9', title: 'Details' }]);
    expect(parseHash('#/feed/details')).toMatchObject({ scope: { kind: 'feed', id: '9' }, details: false });
    expect(parseHash('#/feed/details/details')).toMatchObject({ scope: { kind: 'feed', id: '9' }, details: true });
  });

  it('still resolves a feed’s name from before it was renamed', () => {
    setRouteNames(cats, feeds);
    setRouteNames(cats, [{ id: '12', title: 'Kernel Monthly' }, ...feeds.slice(1)]);
    expect(parseHash('#/feed/kernel-weekly').scope).toEqual({ kind: 'feed', id: '12' });
    expect(routeHash({ kind: 'feed', id: '12' }, 'unread')).toBe('#/feed/kernel-monthly');
    // Once another feed takes the old name, it's that feed's.
    setRouteNames(cats, [{ id: '12', title: 'Kernel Monthly' }, { id: '40', title: 'Kernel Weekly' }]);
    expect(parseHash('#/feed/kernel-weekly').scope).toEqual({ kind: 'feed', id: '40' });
  });

  it('is not ready until names are known, and still accepts old id links', () => {
    expect(parseHash('#/feed/kernel-weekly').ready).toBe(false);
    setRouteNames(cats, feeds);
    expect(parseHash('#/feed/12')).toMatchObject({ scope: { kind: 'feed', id: '12' }, ready: true });
    expect(parseHash('#/category/user%2F-%2Flabel%2FTech%20News').scope).toEqual({ kind: 'category', id: 'user/-/label/Tech News' });
    expect(parseHash('#/category/user/-/label/Tech News').scope).toEqual({ kind: 'category', id: 'user/-/label/Tech News' });
    expect(scopeExists(parseHash('#/feed/gone').scope)).toBe(false);
  });

  it('keeps All and Settings as they were', () => {
    expect(parseHash('#/')).toEqual({ page: 'reader', scope: { kind: 'all' }, filter: 'unread', ready: true, details: false });
    expect(parseHash('#/settings').page).toBe('settings');
    expect(slugify('日本のニュース')).toBe('日本のニュース');
    expect(slugify('!!!')).toBe('untitled');
  });
});

describe('collections', () => {
  it('tallies by key, skipping items without one, into existing counts', () => {
    const counts = { a: 1 };
    expect(tally([{ f: 'a' }, { f: 'b' }, { f: undefined }, { f: 'a' }], (x) => x.f, counts)).toEqual({ a: 3, b: 1 });
    expect(tally(['x', 'x'], (x) => x, {}, -1)).toEqual({ x: -2 });
  });

  it('splits into runs of at most the given size', () => {
    expect(chunks([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunks([], 3)).toEqual([]);
  });
});

describe('nextScope', () => {
  // Sidebar order: News (a, b), Tech (c), Empty (none), Misc (d).
  const order = {
    categories: [{ id: 'news' }, { id: 'tech' }, { id: 'empty' }, { id: 'misc' }],
    feedsByCategory: new Map([
      ['news', [{ id: 'a' }, { id: 'b' }]],
      ['tech', [{ id: 'c' }]],
      ['misc', [{ id: 'd' }]],
    ]),
  };
  const only = (...ids: string[]) => (id: string) => ids.includes(id);

  it('moves to the next category that has something, skipping ones that don’t', () => {
    expect(nextScope({ kind: 'category', id: 'news' }, order, only('d'))).toEqual({ kind: 'category', id: 'misc' });
    expect(nextScope({ kind: 'category', id: 'news' }, order, only('a', 'c'))).toEqual({ kind: 'category', id: 'tech' });
  });

  it('wraps around to the start, but never returns the current view', () => {
    expect(nextScope({ kind: 'category', id: 'misc' }, order, only('b'))).toEqual({ kind: 'category', id: 'news' });
    expect(nextScope({ kind: 'category', id: 'news' }, order, only('a'))).toBeNull();
  });

  it('moves between feeds across categories', () => {
    expect(nextScope({ kind: 'feed', id: 'b' }, order, only('a', 'c'))).toEqual({ kind: 'feed', id: 'c' });
    expect(nextScope({ kind: 'feed', id: 'd' }, order, only('a', 'd'))).toEqual({ kind: 'feed', id: 'a' });
  });

  it('has no next for All, or when nothing else has anything', () => {
    expect(nextScope({ kind: 'all' }, order, () => true)).toBeNull();
    expect(nextScope({ kind: 'feed', id: 'a' }, order, () => false)).toBeNull();
  });
});

describe('timeAgo', () => {
  const now = Date.parse('2026-12-01T12:00:00Z');
  it('says how long ago, in the largest whole unit', () => {
    expect(timeAgo(now - 20_000, now)).toBe('just now');
    expect(timeAgo(now - 60_000, now)).toBe('1 minute ago');
    expect(timeAgo(now - 59 * 60_000, now)).toBe('59 minutes ago');
    expect(timeAgo(now - 2 * 3600_000, now)).toBe('2 hours ago');
    expect(timeAgo(now - 30 * 3600_000, now)).toBe('1 day ago');
  });
});
