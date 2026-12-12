import { Fragment, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { CircleAlert, CirclePause, Check, ChevronRight, Clock, Copy, ExternalLink, RefreshCw } from 'lucide-react';
import type { CategoryChoice, Feed, FeedChanges, FeedSettings, Filter, Scope } from '../api/types';
import { describeError, HttpError, UNCATEGORIZED } from '../api/types';
import { timeAgo } from '../lib/dates';
import { withScheme } from '../api/http';
import { useActions, useBackend, useCategories, useFeeds } from '../hooks/data';
import { useOnline } from '../lib/network';
import { navigate, routeHash } from '../lib/route';
import { toast } from '../lib/toast';
import { UnsubscribeConfirm, useUnsubscribeFeed } from './Unsubscribe';
import { Sheet, SheetClose } from './Sheet';
import { Field, inputClass, Notice, Switch } from './ui';

// ---- Opening and closing: the details are a page in the history (#/feed/<name>/details) ----

/** This visit opened the details itself, so closing them goes back to the entry underneath. */
let openedHere = false;

/** Opens a feed's details over it, as a new history entry (Back closes them). */
export function openFeedDetails(feedId: string, filter: Filter) {
  openedHere = true;
  navigate(routeHash({ kind: 'feed', id: feedId }, filter, true));
}

/** Back to the feed underneath: the entry it came from, or (opened from a link) the feed's own URL in its place. */
function closeFeedDetails(scope: Scope, filter: Filter) {
  if (openedHere) {
    openedHere = false;
    history.back();
  } else {
    location.replace(routeHash(scope, filter));
  }
}

// ---- The sheet ----

const NEW = '__new';

/**
 * Cancel and Save: the same size. Phones: they share the room beside Unsubscribe equally (so they fit the
 * narrowest screens). Desktop: a fixed width, wide enough for "Saving…" so Save doesn't change width while it works.
 */
const footerButton =
  'h-[50px] min-w-0 flex-1 rounded-[14px] border text-base font-semibold md:h-10 md:w-[92px] md:flex-none md:rounded-[10px] md:text-sm';

/** A text input with a small button inside its right edge (copy, open). */
function WithAction({ children, action }: { children: ReactNode; action: ReactNode }) {
  return (
    <div className="relative">
      {children}
      <div className="absolute inset-y-0 right-1 flex items-center">{action}</div>
    </div>
  );
}

const actionClass =
  'flex h-10 w-10 items-center justify-center rounded-lg text-muted2 hover:bg-seg-bg hover:text-text md:h-9 md:w-9 [&[aria-disabled=true]]:pointer-events-none [&[aria-disabled=true]]:opacity-40';

function CopyButton({ value, label }: { value: string; label: string }) {
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const id = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(id);
  }, [copied]);
  return (
    <button
      type="button"
      aria-label={`Copy ${label}`}
      title={`Copy ${label}`}
      disabled={!value}
      onClick={() =>
        navigator.clipboard?.writeText(value).then(
          () => setCopied(true),
          () => toast('Couldn’t copy to the clipboard', 'error'),
        )
      }
      className={`${actionClass} disabled:opacity-40`}
    >
      {copied ? <Check size={17} aria-hidden className="text-ok-fg" /> : <Copy size={17} aria-hidden />}
    </button>
  );
}

/** Re-renders every 30 seconds, so "5 minutes ago" stays true while the sheet is open. */
function useMinuteTick() {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);
}

/**
 * When the server last fetched the feed and whether that worked, with a button to fetch it now. A feed the
 * server keeps failing to fetch gets a red box with the server's reason.
 */
function FeedStatusPanel({ feed }: { feed: Feed }) {
  const backend = useBackend();
  const { refreshFeed } = useActions();
  const online = useOnline();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useMinuteTick();
  const canRefresh = !!backend.refreshFeed;
  if (!canRefresh && !feed.checkedAt && !feed.error && !feed.paused) return null;

  async function refresh() {
    setBusy(true);
    setError(null);
    try {
      await refreshFeed(feed);
    } catch (err) {
      // When the server tried and failed, the feed's own error (reloaded by then) says why.
      if (!(err instanceof HttpError && err.status >= 500)) setError(describeError(err));
    } finally {
      setBusy(false);
    }
  }

  const checked = feed.checkedAt ? timeAgo(feed.checkedAt) : null;
  const broken = feed.error && !feed.paused;
  const button = canRefresh && (
    <button
      type="button"
      onClick={refresh}
      disabled={busy || !online}
      title={online ? 'Ask your server to fetch this feed now' : 'Refreshing needs a connection to your server'}
      className={`flex h-10 flex-none items-center gap-1.5 rounded-[10px] px-3 text-[14px] font-semibold disabled:opacity-50 md:h-8 md:rounded-lg md:px-2.5 md:text-[13px] ${
        broken ? 'bg-err-fg/10 text-err-fg enabled:hover:bg-err-fg/15' : 'text-accent enabled:hover:bg-seg-bg'
      }`}
    >
      <RefreshCw size={15} aria-hidden className={busy ? 'animate-spin' : ''} />
      {busy ? 'Refreshing…' : broken ? 'Try again' : 'Refresh'}
    </button>
  );

  return (
    <div className="flex flex-col gap-2">
      {broken ? (
        <div role="status" className="flex flex-col gap-2.5 rounded-xl bg-err-bg px-3.5 py-3 text-err-fg">
          <div className="flex gap-2.5">
            <CircleAlert size={18} aria-hidden className="mt-px flex-none" />
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-[14px] font-semibold">Your server can’t update this feed</span>
              <span className="text-[13px] leading-snug break-words">{feed.error!.message}</span>
              <span className="text-[12.5px] opacity-80">
                Failed {feed.error!.count === 1 ? 'once' : `${feed.error!.count} times in a row`}
                {checked && ` · last tried ${checked}`}
              </span>
            </div>
          </div>
          {button && <div className="flex justify-end">{button}</div>}
        </div>
      ) : (
        <div className="flex min-h-12 items-center gap-2.5 rounded-xl border border-border py-1 pr-1 pl-3.5 md:min-h-11">
          {feed.paused ? <CirclePause size={17} aria-hidden className="flex-none text-muted2" /> : <Clock size={17} aria-hidden className="flex-none text-muted2" />}
          <span className="min-w-0 flex-1 text-[13.5px] text-muted2">
            {feed.paused ? 'Updates paused' : checked ? `Checked for new articles ${checked}` : 'Not checked yet'}
            {feed.paused && checked && ` · last checked ${checked}`}
          </span>
          {button}
        </div>
      )}
      {error && (
        <Notice tone="error" role="alert">
          {error}
        </Notice>
      )}
    </div>
  );
}

/** A small heading between groups of fields. */
function SectionHeading({ children }: { children: ReactNode }) {
  return <h3 className="-mb-1 pt-2 text-[12px] font-semibold tracking-wide text-muted uppercase">{children}</h3>;
}

const monoInput = `${inputClass} font-mono text-[14px] md:text-[13px]`;

type SettingsGroup = 'Fetching' | 'Filters' | 'Sign-in and user agent';

/**
 * The server's fetch settings for a feed (Miniflux). Settings the server has away from their defaults are shown
 * under their headings; the rest wait under "More settings". Which is which goes by the saved values, not the
 * edits, so a field doesn't jump out of the section while it's being typed in.
 */
function FeedSettingsFields({
  settings,
  saved,
  onChange,
  loading,
  loadError,
  needsConnection,
}: {
  settings: FeedSettings;
  /** The server's values (defaults until they've loaded). */
  saved: FeedSettings;
  onChange(changes: Partial<FeedSettings>): void;
  loading: boolean;
  loadError: string | null;
  needsConnection: boolean;
}) {
  const off = loading || !!loadError || needsConnection;
  const text = (id: string, key: 'blocklistRules' | 'keeplistRules' | 'userAgent' | 'username', mono: boolean, placeholder?: string) => (
    <input
      id={id}
      autoComplete="off"
      spellCheck={false}
      disabled={off}
      placeholder={placeholder}
      value={settings[key]}
      onChange={(e) => onChange({ [key]: e.target.value })}
      className={mono ? monoInput : inputClass}
    />
  );

  const items: { group: SettingsGroup; set: boolean; node: ReactNode }[] = [
    {
      group: 'Fetching',
      set: saved.crawler !== NO_SETTINGS.crawler,
      node: (
        <Switch
          key="crawler"
          id="feed-crawler"
          label="Download full articles"
          hint="Your server fetches each article from its website, for feeds that only include a summary."
          checked={settings.crawler}
          disabled={off}
          onChange={(crawler) => onChange({ crawler })}
        />
      ),
    },
    {
      group: 'Fetching',
      set: saved.paused !== NO_SETTINGS.paused,
      node: (
        <Switch
          key="paused"
          id="feed-paused"
          label="Pause updates"
          hint="Your server stops checking this feed. Articles you already have stay."
          checked={settings.paused}
          disabled={off}
          onChange={(paused) => onChange({ paused })}
        />
      ),
    },
    {
      group: 'Filters',
      set: !!saved.blocklistRules,
      node: (
        <Field key="blocklist" id="feed-blocklist" label="Skip articles matching" hint="A regular expression, checked against each new article’s title, link, author and tags.">
          {text('feed-blocklist', 'blocklistRules', true, 'e.g. (?i)sponsored|giveaway')}
        </Field>
      ),
    },
    {
      group: 'Filters',
      set: !!saved.keeplistRules,
      node: (
        <Field key="keeplist" id="feed-keeplist" label="Only keep articles matching" hint="Leave empty to keep everything that isn’t skipped.">
          {text('feed-keeplist', 'keeplistRules', true, 'e.g. (?i)release|security')}
        </Field>
      ),
    },
    {
      group: 'Sign-in and user agent',
      // Username and password go together.
      set: !!(saved.username || saved.password),
      node: (
        <div key="login" className="grid grid-cols-1 gap-4 sm:grid-cols-2 sm:gap-3">
          <Field id="feed-username" label="Username">
            {text('feed-username', 'username', false)}
          </Field>
          <Field id="feed-password" label="Password">
            <input
              id="feed-password"
              type="password"
              autoComplete="new-password"
              disabled={off}
              value={settings.password}
              onChange={(e) => onChange({ password: e.target.value })}
              className={inputClass}
            />
          </Field>
        </div>
      ),
    },
    {
      group: 'Sign-in and user agent',
      set: !!saved.userAgent,
      node: (
        <Field key="ua" id="feed-user-agent" label="User agent" hint="For sites that turn away unknown apps. Leave empty for your server’s default.">
          {text('feed-user-agent', 'userAgent', true, 'Mozilla/5.0 …')}
        </Field>
      ),
    },
  ];

  /** The items under their group headings, in order. */
  const grouped = (list: typeof items) =>
    list.map((item, i) => (
      <Fragment key={i}>
        {item.group !== list[i - 1]?.group && <SectionHeading>{item.group}</SectionHeading>}
        {item.node}
      </Fragment>
    ));

  const shown = items.filter((i) => i.set);
  const more = items.filter((i) => !i.set);
  return (
    <>
      {loadError && <Notice tone="error">Couldn’t load this feed’s settings. {loadError}</Notice>}
      {needsConnection && <p className="text-[13px] text-muted2">Settings need a connection to your server.</p>}
      {grouped(shown)}
      {more.length > 0 && (
        <details className="group flex flex-col">
          <summary className="-mx-1 flex h-11 cursor-pointer list-none items-center gap-1.5 rounded-lg px-1 text-[12px] font-semibold tracking-wide text-muted uppercase hover:text-text [&::-webkit-details-marker]:hidden">
            <ChevronRight size={15} aria-hidden className="transition-transform group-open:rotate-90" />
            {shown.length ? 'More settings' : 'Settings'}
          </summary>
          <div className="flex flex-col gap-4 md:gap-[18px]">{grouped(more)}</div>
        </details>
      )}
    </>
  );
}

const NO_SETTINGS: FeedSettings = { crawler: false, paused: false, blocklistRules: '', keeplistRules: '', userAgent: '', username: '', password: '' };

/** The feed's settings from the server (read each time the sheet opens), and the user's edits to them. */
function useFeedSettings(feedId: string) {
  const backend = useBackend();
  const online = useOnline();
  const supported = !!backend.getFeedSettings;
  const [loaded, setLoaded] = useState<FeedSettings | null>(null);
  const [edits, setEdits] = useState<Partial<FeedSettings>>({});
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    if (!supported || loaded || !online) return;
    let live = true;
    setLoadError(null);
    backend.getFeedSettings!(feedId).then(
      (s) => live && setLoaded(s),
      (err: unknown) => live && setLoadError(describeError(err)),
    );
    return () => {
      live = false;
    };
  }, [backend, feedId, supported, loaded, online]);

  const settings = { ...(loaded ?? NO_SETTINGS), ...edits };
  // Only what differs from the server's values.
  const changed: Partial<FeedSettings> = {};
  if (loaded) {
    for (const key of Object.keys(edits) as (keyof FeedSettings)[]) {
      if (settings[key] !== loaded[key]) Object.assign(changed, { [key]: typeof settings[key] === 'string' ? (settings[key] as string).trim() : settings[key] });
    }
  }
  return {
    supported,
    settings,
    saved: loaded ?? NO_SETTINGS,
    changed,
    loading: supported && !loaded && !loadError,
    loadError,
    /** Offline before they loaded: nothing went wrong, they just can't be read yet. */
    needsConnection: supported && !loaded && !loadError && !online,
    edit: (c: Partial<FeedSettings>) => setEdits((e) => ({ ...e, ...c })),
  };
}

/** "Name · Category · Feed address · Website", editable where the server allows it. */
function FeedDetailsForm({ feed, onDone, onUnsubscribe }: { feed: Feed; onDone(): void; onUnsubscribe(): void }) {
  const backend = useBackend();
  const editable = backend.editableFeedFields;
  const categories = useCategories() ?? [];
  const { editFeed } = useActions();
  const online = useOnline();

  const currentCategory = feed.categoryId ?? UNCATEGORIZED;
  const [title, setTitle] = useState(feed.title);
  const [category, setCategory] = useState(currentCategory);
  const [newTitle, setNewTitle] = useState('');
  const [feedUrl, setFeedUrl] = useState(feed.feedUrl ?? '');
  const [siteUrl, setSiteUrl] = useState(feed.siteUrl ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fetching = useFeedSettings(feed.id);

  // What would be sent: only fields that changed (and that this server can change).
  const changes: FeedChanges = {};
  if (editable.has('title') && title.trim() !== feed.title) changes.title = title.trim();
  if (editable.has('category') && (category !== currentCategory || category === NEW)) {
    changes.category = category === NEW ? { newTitle: newTitle.trim() } : ({ id: category } satisfies CategoryChoice);
  }
  if (editable.has('feedUrl') && feedUrl.trim() !== (feed.feedUrl ?? '')) changes.feedUrl = withScheme(feedUrl.trim());
  if (editable.has('siteUrl') && siteUrl.trim() !== (feed.siteUrl ?? '')) changes.siteUrl = withScheme(siteUrl.trim());
  if (Object.keys(fetching.changed).length) changes.settings = fetching.changed;
  const dirty = Object.keys(changes).length > 0;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!dirty) return onDone();
    if (!online) return setError('You’re offline. Saving changes needs a connection to your server.');
    if ('title' in changes && !changes.title) return setError('Give the feed a name.');
    if (category === NEW && !newTitle.trim()) return setError('Give the new category a name.');
    if ('feedUrl' in changes && !feedUrl.trim()) return setError('Enter the feed’s address.');
    if ('siteUrl' in changes && !siteUrl.trim()) return setError('Enter the website’s address.');
    setBusy(true);
    setError(null);
    try {
      await editFeed(feed, changes);
      toast(`Saved changes to ${changes.title ?? feed.title}`);
      onDone();
    } catch (err) {
      setError(describeError(err));
      setBusy(false);
    }
  }

  const readOnlyHint = 'Your server doesn’t let apps change this.';
  const site = siteUrl.trim() ? withScheme(siteUrl.trim()) : '';

  return (
    // The fields scroll; the message and buttons stay put at the bottom.
    <form onSubmit={submit} noValidate className="flex min-h-0 flex-1 flex-col">
      <div className="-mx-[18px] flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto overscroll-contain px-[18px] pt-3 pb-5 md:-mx-6 md:gap-[18px] md:px-6 md:pt-4">
        <FeedStatusPanel feed={feed} />

        <Field id="feed-title" label="Name" hint={editable.has('title') ? undefined : readOnlyHint}>
          <input
            id="feed-title"
            autoComplete="off"
            readOnly={!editable.has('title')}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={`${inputClass} read-only:text-muted2`}
          />
        </Field>

        <Field id="feed-edit-category" label="Category" hint={editable.has('category') ? undefined : readOnlyHint}>
          <select
            id="feed-edit-category"
            value={category}
            disabled={!editable.has('category')}
            onChange={(e) => setCategory(e.target.value)}
            className={`${inputClass} px-3 disabled:text-muted2`}
          >
            {categories.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
            {!categories.some((c) => c.id === currentCategory) && <option value={currentCategory}>Uncategorized</option>}
            <option value={NEW}>New category…</option>
          </select>
          {category === NEW && (
            <input
              aria-label="New category name"
              placeholder="New category name"
              autoFocus
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              className={inputClass}
            />
          )}
        </Field>

        <Field
          id="feed-edit-url"
          label="Feed address"
          hint={editable.has('feedUrl') ? 'Where your server fetches new articles from. Change it if the feed has moved.' : readOnlyHint}
        >
          <WithAction action={<CopyButton value={feedUrl.trim()} label="feed address" />}>
            <input
              id="feed-edit-url"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              readOnly={!editable.has('feedUrl')}
              placeholder={editable.has('feedUrl') ? 'https://example.com/feed.xml' : 'Not reported by your server'}
              value={feedUrl}
              onChange={(e) => setFeedUrl(e.target.value)}
              className={`${inputClass} pr-12 read-only:text-muted2`}
            />
          </WithAction>
        </Field>

        <Field id="feed-edit-site" label="Website" hint={editable.has('siteUrl') ? undefined : readOnlyHint}>
          <WithAction
            action={
              <a
                href={site || undefined}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open website"
                title="Open website"
                aria-disabled={!site}
                className={actionClass}
              >
                <ExternalLink size={17} aria-hidden />
              </a>
            }
          >
            <input
              id="feed-edit-site"
              type="url"
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              readOnly={!editable.has('siteUrl')}
              placeholder={editable.has('siteUrl') ? 'https://example.com' : 'Not reported by your server'}
              value={siteUrl}
              onChange={(e) => setSiteUrl(e.target.value)}
              className={`${inputClass} pr-12 read-only:text-muted2`}
            />
          </WithAction>
        </Field>

        {fetching.supported && (
          <FeedSettingsFields settings={fetching.settings} saved={fetching.saved} onChange={fetching.edit} loading={fetching.loading} loadError={fetching.loadError} needsConnection={fetching.needsConnection} />
        )}
      </div>

      <div className="-mx-[18px] flex flex-none flex-col gap-3 border-t border-border px-[18px] pt-3 pb-[max(12px,env(safe-area-inset-bottom))] md:-mx-6 md:px-6 md:pt-4 md:pb-0">
        {error ? (
          <Notice tone="error" role="alert">
            {error}
          </Notice>
        ) : (
          !online && dirty && <Notice tone="error">You’re offline. Saving changes needs a connection to your server.</Notice>
        )}
        <div className="flex items-center gap-2 md:gap-2.5">
          <button
            type="button"
            onClick={onUnsubscribe}
            disabled={!online}
            title={online ? undefined : 'Unsubscribing needs a connection to your server'}
            className="-ml-2 mr-auto h-[50px] rounded-[14px] px-2 text-[15px] font-semibold text-err-fg enabled:hover:bg-err-bg disabled:opacity-40 md:-ml-3 md:h-10 md:rounded-[10px] md:px-3 md:text-sm"
          >
            Unsubscribe
          </button>
          <SheetClose className={`${footerButton} border-input-border`}>Cancel</SheetClose>
          <button type="submit" disabled={busy || !dirty || !online} className={`${footerButton} border-transparent bg-accent text-on-accent disabled:opacity-50`}>
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </form>
  );
}

/** The feed details sheet, open while the URL is a feed's details page (see openFeedDetails). Rendered once, by the reader. */
export function FeedDetailsHost({ scope, filter, ready, details }: { scope: Scope; filter: Filter; ready: boolean; details: boolean }) {
  const feeds = useFeeds();
  // A link to a feed that's gone is sent to All by the reader; until names are known, nothing shows.
  const feed = details && ready && scope.kind === 'feed' ? feeds?.find((f) => f.id === scope.id) : undefined;
  const [confirming, setConfirming] = useState<Feed | null>(null);
  const unsubscribe = useUnsubscribeFeed(filter);
  const close = () => closeFeedDetails(scope, filter);

  // Closed some other way (Back, a link): the next close mustn't go back again.
  useEffect(() => {
    if (!details) openedHere = false;
  }, [details]);

  return (
    <>
      <Sheet
        open={!!feed && !confirming}
        onOpenChange={(o) => !o && close()}
        title="Feed details"
        side="full"
        closeButton={false}
        autoFocus={false}
        // Phones: the whole screen. Desktop: a centred dialog, no taller than the window.
        className="px-[18px] md:inset-auto md:top-[100px] md:left-1/2 md:max-h-[calc(100dvh-140px)] md:w-[500px] md:max-w-[calc(100%-32px)] md:-translate-x-1/2 md:rounded-2xl md:p-6 md:shadow-2xl"
      >
        {/* Keyed so the form starts from the feed's saved details each time it opens. */}
        {feed && <FeedDetailsForm key={feed.id} feed={feed} onDone={close} onUnsubscribe={() => setConfirming(feed)} />}
      </Sheet>
      {confirming && (
        <UnsubscribeConfirm
          feed={confirming}
          onClose={() => setConfirming(null)}
          onConfirm={() => {
            const f = confirming;
            setConfirming(null);
            // Leaves the details page for the rest of the feed's category (or everything) in its place.
            unsubscribe(f);
          }}
        />
      )}
    </>
  );
}
