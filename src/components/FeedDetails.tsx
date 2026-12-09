import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Check, Copy, ExternalLink } from 'lucide-react';
import type { CategoryChoice, Feed, FeedChanges, Filter, Scope } from '../api/types';
import { describeError, UNCATEGORIZED } from '../api/types';
import { withScheme } from '../api/http';
import { useActions, useBackend, useCategories, useFeeds } from '../hooks/data';
import { useOnline } from '../lib/network';
import { navigate, routeHash } from '../lib/route';
import { toast } from '../lib/toast';
import { UnsubscribeConfirm, useUnsubscribeFeed } from './Unsubscribe';
import { Sheet, SheetClose } from './Sheet';
import { Field, inputClass, Notice } from './ui';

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

  // What would be sent: only fields that changed (and that this server can change).
  const changes: FeedChanges = {};
  if (editable.has('title') && title.trim() !== feed.title) changes.title = title.trim();
  if (editable.has('category') && (category !== currentCategory || category === NEW)) {
    changes.category = category === NEW ? { newTitle: newTitle.trim() } : ({ id: category } satisfies CategoryChoice);
  }
  if (editable.has('feedUrl') && feedUrl.trim() !== (feed.feedUrl ?? '')) changes.feedUrl = withScheme(feedUrl.trim());
  if (editable.has('siteUrl') && siteUrl.trim() !== (feed.siteUrl ?? '')) changes.siteUrl = withScheme(siteUrl.trim());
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
            Unsubscribe…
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
