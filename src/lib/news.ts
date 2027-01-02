/** Pure helpers for the AI News surfaces: URL query state, diverse teaser
 *  picks, date-bucketed row markup, and the pager. String building only - no
 *  DOM access here, so the Astro build and the browser controller render
 *  identical markup. */

import { NEWS_SOURCE, newsDate } from './api';
import type { ApiNews, ApiNewsSource, ApiNewsVideo, ApiPageMeta, NewsQuery } from './api';

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

/** The four lens groups the API registry assigns every source. Order is the
 *  chip order on /news. */
export const NEWS_GROUPS = [
  { value: 'lab', label: 'Lab' },
  { value: 'press', label: 'Press' },
  { value: 'research', label: 'Research' },
  { value: 'digest', label: 'Digest' },
] as const;

export type NewsGroupValue = (typeof NEWS_GROUPS)[number]['value'];

/** Display label for a group slug; unknown or absent groups render "News". */
export function newsGroupLabel(group: string | undefined): string {
  return NEWS_GROUPS.find((g) => g.value === group)?.label ?? 'News';
}

/** The query state /news carries in its URL: search text, lens group, source
 *  name, and 1-based page. Anything the API would reject is dropped here so a
 *  shared link can never produce a 400. */
export interface NewsParams {
  q: string;
  group: string;
  source: string;
  page: number;
}

/** Source shown first when /news opens bare (no q, group, or source in the
 *  URL). The registry spelling matters: the API matches source names
 *  case-insensitively, and `withRegistrySource` canonicalizes the rest. */
export const DEFAULT_NEWS_SOURCE = NEWS_SOURCE;

/** URL value for the explicit all-sources view. Internal state keeps `''`
 *  for all sources; the API treats the literal name `all` as an unknown
 *  source, so this spelling never leaves the frontend. */
export const ALL_NEWS_SOURCES = 'all';

/** The canonical state /news opens with: the default source, no lens, page 1. */
export const DEFAULT_NEWS_PARAMS: NewsParams = { q: '', group: '', source: DEFAULT_NEWS_SOURCE, page: 1 };

/** Read the query out of a URL search string (`location.search` or a link's
 *  `?...` part). Unknown group values fall back to unfiltered. A bare URL
 *  (no q, group, or source) opens on the default source; an explicit
 *  `source=all` is the all-sources view. */
export function readNewsParams(search: string): NewsParams {
  const params = new URLSearchParams(search);
  const groupRaw = params.get('group') ?? '';
  const group = NEWS_GROUPS.some((g) => g.value === groupRaw) ? groupRaw : '';
  const q = params.get('q') ?? '';
  const parsed = Number.parseInt(params.get('page') ?? '1', 10);
  const rawSource = params.get('source');
  let source = '';
  if (rawSource === null) {
    source = !group && !q.trim() ? DEFAULT_NEWS_SOURCE : '';
  } else if (rawSource.trim().toLowerCase() !== ALL_NEWS_SOURCES) {
    source = rawSource;
  }
  return {
    q,
    group,
    source,
    page: Number.isFinite(parsed) && parsed >= 1 ? parsed : 1,
  };
}

/** One URL for one query state. `withPage` forces the page param even on
 *  page 1, which pager links always carry so each page is a distinct URL. */
export function newsHrefFor(next: NewsParams, withPage = false): string {
  const params = new URLSearchParams();
  if (next.q) params.set('q', next.q);
  if (next.group) params.set('group', next.group);
  const bare = !next.q.trim() && !next.group;
  if (next.source) {
    if (!(bare && next.source === DEFAULT_NEWS_SOURCE)) params.set('source', next.source);
  } else if (bare) {
    params.set('source', ALL_NEWS_SOURCES);
  }
  if (withPage || next.page > 1) params.set('page', String(next.page));
  const search = params.toString();
  return `/news/${search ? `?${search}` : ''}`;
}

/** True for every /news URL this site generates: the bare path, the slash
 *  form, and any query string. The page script intercepts clicks on these to
 *  fetch in place; anything else keeps the browser's default behaviour. */
export function isNewsHref(href: string): boolean {
  return href === '/news' || href === '/news/' || href.startsWith('/news?') || href.startsWith('/news/?');
}

/** Rows per request on /news. Matches the build snapshot and stays under the
 *  API cap of 100. */
export const NEWS_PAGE_SIZE = 30;

/** The API query for one URL state. Blank text and page 1 ride as unset. */
export function newsApiQuery(next: NewsParams): NewsQuery {
  return {
    q: next.q.trim() || undefined,
    group: next.group || undefined,
    source: next.source || undefined,
    page: next.page,
    perPage: NEWS_PAGE_SIZE,
  };
}

/** Stored rows per lens group, summed from the source list. Drives the chip
 *  counts; sources without rows still count as zero. */
export function newsGroupCounts(sources: ApiNewsSource[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const source of sources) {
    counts[source.group] = (counts[source.group] ?? 0) + source.count;
  }
  return counts;
}

/** The sources one lens offers; every source when no lens is active. */
export function newsSourcesIn(sources: ApiNewsSource[], group: string): ApiNewsSource[] {
  return group ? sources.filter((source) => source.group === group) : sources;
}

/** Switch lens without building an empty pair: the API answers zero rows when
 *  the source is outside the group, so such a source is dropped. */
export function withNewsGroup(next: NewsParams, group: string, sources: ApiNewsSource[]): NewsParams {
  const fits = !group || newsSourcesIn(sources, group).some((source) => source.name === next.source);
  return { ...next, group, source: fits ? next.source : '', page: 1 };
}

/** The API matches sources without letter case; the registry spelling keeps
 *  counts, options, and pills in step with a hand-written URL. */
export function withRegistrySource(next: NewsParams, sources: ApiNewsSource[]): NewsParams {
  const wanted = next.source.trim().toLowerCase();
  const source = sources.find((item) => item.name.toLowerCase() === wanted)?.name ?? next.source;
  return { ...next, source };
}

export type NewsFilterKey = 'q' | 'group' | 'source';

/** The active filters in panel order, each with its pill label. */
export function activeNewsFilters(next: NewsParams): { key: NewsFilterKey; label: string }[] {
  const filters: { key: NewsFilterKey; label: string }[] = [];
  const q = next.q.trim();
  if (q) filters.push({ key: 'q', label: `Search: "${q}"` });
  if (next.group) filters.push({ key: 'group', label: `Lens: ${newsGroupLabel(next.group)}` });
  if (next.source && next.source !== DEFAULT_NEWS_SOURCE) {
    filters.push({ key: 'source', label: `Source: ${next.source}` });
  } else if (!next.source && !next.group && !q) {
    filters.push({ key: 'source', label: 'Source: All sources' });
  }
  return filters;
}

/** "Showing 31-60 of 1544 news items" for one page of results. */
export function newsResultRange(meta: ApiPageMeta, rowCount: number): string {
  const noun = meta.total === 1 ? 'news item' : 'news items';
  if (rowCount === 0) return `${rowCount} of ${meta.total} ${noun}`;
  const start = (meta.page - 1) * meta.per_page + 1;
  const end = Math.min(meta.page * meta.per_page, meta.total);
  return `Showing ${start === end ? start : `${start}-${end}`} of ${meta.total} ${noun}`;
}

/** Pick `count` entries that spread across sources: at most `maxPerSource`
 *  rows from any one source on the first pass, then fill the rest newest-first
 *  so a thin registry never returns fewer than `count` when entries exist.
 *  Input order is preserved, so callers pass newest-first API order. */
export function pickDiverseNews(entries: ApiNews[], count: number, maxPerSource: number): ApiNews[] {
  const picked = new Set<ApiNews>();
  const perSource = new Map<string, number>();
  const key = (entry: ApiNews) => entry.source?.trim() ?? '';
  for (const capped of [true, false]) {
    for (const entry of entries) {
      if (picked.size >= count) return [...picked];
      if (picked.has(entry)) continue;
      const used = perSource.get(key(entry)) ?? 0;
      if (capped && used >= maxPerSource) continue;
      picked.add(entry);
      perSource.set(key(entry), used + 1);
    }
  }
  return [...picked];
}

/** Date buckets for grouped rendering, compared on UTC calendar days because
 *  `published_at` is a UTC instant. A split date simply re-heads on the next
 *  page - grouping is per rendered page, never across the whole catalog. */
export type NewsBucket = 'Today' | 'Yesterday' | 'Earlier this week' | 'Older';

const DAY_MS = 86_400_000;

export function newsBucket(publishedAt: string, now: Date): NewsBucket {
  const published = new Date(publishedAt);
  if (Number.isNaN(+published)) return 'Older';
  const todayStart = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const publishedStart = Date.UTC(published.getUTCFullYear(), published.getUTCMonth(), published.getUTCDate());
  const days = Math.round((todayStart - publishedStart) / DAY_MS);
  if (days <= 0) return 'Today';
  if (days === 1) return 'Yesterday';
  if (days < 7) return 'Earlier this week';
  return 'Older';
}

/** Column headers for `newsRowsHtml` rows, shared by /news and the homepage. */
export const NEWS_HEAD_HTML =
  '<tr><th scope="col">Article</th><th scope="col" class="col-category">Lens</th>' +
  '<th scope="col" class="col-author">Source</th><th scope="col" class="col-date">Published</th></tr>';

/** Opens with a no-break space so the cue never wraps away from the last
 *  title word; the variation selector stops iOS drawing the arrow as emoji. */
const EXTERNAL_CUE = '<span aria-hidden="true">&nbsp;&#8599;&#xFE0E;</span>';

/** One news row in the site's table vocabulary: title + summary, lens link,
 *  source link, and date. Group and source cells link back to
 *  /news filtered, so every cell is a working filter. */
function newsRowHtml(entry: ApiNews, now: Date): string {
  const source = entry.source?.trim() || NEWS_SOURCE;
  const group = entry.group?.trim() ?? '';
  const groupLabel = newsGroupLabel(group || undefined);
  const summary =
    entry.summary && entry.summary !== entry.title ? `<span class="entry-summary">${esc(entry.summary)}</span>` : '';
  const groupCell =
    group && groupLabel !== 'News'
      ? `<td class="c category-cell"><a href="/news/?group=${esc(group)}">${esc(groupLabel)}</a></td>`
      : `<td class="c category-cell">News</td>`;
  const sourceCell = `<td class="c author-cell"><a href="/news/?source=${encodeURIComponent(source)}">${esc(source)}</a></td>`;
  const attrs = ` data-text="${esc(`${entry.title} ${entry.summary} ${source}`.toLowerCase())}"`;
  return (
    `<tr${attrs}><td class="entry-main">` +
    `<a class="entry-title" href="${esc(entry.url)}">${esc(entry.title)}${EXTERNAL_CUE}</a>${summary}</td>` +
    `${groupCell}${sourceCell}<td class="d">${esc(newsDate(entry, now))}</td></tr>`
  );
}

/** `<tbody>` inner HTML for a page of news. `grouped` inserts a date-header
 *  row whenever the UTC day bucket changes; ungrouped is the homepage teaser.
 *  `now` is injectable so builds and tests pick the bucket boundary. */
export function newsRowsHtml(entries: ApiNews[], options: { grouped?: boolean; now?: Date } = {}): string {
  const grouped = options.grouped ?? false;
  const now = options.now ?? new Date();
  let html = '';
  let lastBucket: NewsBucket | '' = '';
  for (const entry of entries) {
    if (grouped) {
      const bucket = newsBucket(entry.published_at, now);
      if (bucket !== lastBucket) {
        lastBucket = bucket;
        html += `<tr class="news-day-head"><th colspan="4">${bucket}</th></tr>`;
      }
    }
    html += newsRowHtml(entry, now);
  }
  return html;
}

/** Podcast videos stay listed for a rolling seven days. Keep this value in
 *  step with the backend VideoWindow so a stale build never shows older
 *  uploads. */
export const NEWS_VIDEO_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

const YOUTUBE_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;

/** Canonical YouTube watch URL for a validated video id, or ''. */
export function newsVideoUrl(youtubeId: string): string {
  return YOUTUBE_ID_PATTERN.test(youtubeId) ? `https://www.youtube.com/watch?v=${youtubeId}` : '';
}

/** Thumbnail URL derived from a validated video id, or ''. */
export function newsVideoThumb(youtubeId: string): string {
  return YOUTUBE_ID_PATTERN.test(youtubeId) ? `https://i.ytimg.com/vi/${youtubeId}/mqdefault.jpg` : '';
}

/** True when published_at falls inside the rolling seven-day window up to now. */
export function newsVideoInWindow(publishedAt: string, now: Date = new Date()): boolean {
  const published = Date.parse(publishedAt);
  if (!Number.isFinite(published)) return false;
  const current = now.getTime();
  return published <= current && published >= current - NEWS_VIDEO_WINDOW_MS;
}

/** Preview card for one podcast video. The whole card opens YouTube in a new
 *  tab; title and channel are escaped text, and the href and thumbnail come
 *  from the validated id, never from the feed's raw URL. */
export function newsVideoCardHtml(video: ApiNewsVideo, now: Date = new Date()): string {
  const href = newsVideoUrl(video.youtube_id);
  const thumb = newsVideoThumb(video.youtube_id);
  if (!href || !thumb) return '';
  const title = esc(video.title);
  const meta = esc(`${video.channel} · ${newsDate(video, now)}`);
  return (
    `<a class="video-card" href="${esc(href)}" target="_blank" rel="noopener noreferrer" data-published-at="${esc(video.published_at)}">` +
    `<img src="${esc(thumb)}" alt="" width="320" height="180" loading="lazy" decoding="async">` +
    `<span class="video-card-body"><span class="video-card-title">${title}</span>` +
    `<span class="video-card-meta">${meta}</span></span></a>`
  );
}

/** Grid inner HTML for the videos inside the rolling window, in the order
 *  the backend gave (newest first). */
export function newsVideosHtml(videos: ApiNewsVideo[], options: { now?: Date } = {}): string {
  const now = options.now ?? new Date();
  return videos
    .filter((video) => newsVideoInWindow(video.published_at, now))
    .map((video) => newsVideoCardHtml(video, now))
    .join('');
}

/** Page numbers for the pager: every page when short, otherwise first, last,
 *  and a window around the current one - same shape as the tools pager. */
function pageItems(current: number, total: number): (number | '...')[] {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
  const pages = new Set<number>([1, total]);
  for (let p = Math.max(2, current - 1); p <= Math.min(total - 1, current + 1); p += 1) pages.add(p);
  if (current <= 3) for (let p = 2; p <= Math.min(total - 1, 4); p += 1) pages.add(p);
  if (current >= total - 2) for (let p = Math.max(2, total - 3); p <= total - 1; p += 1) pages.add(p);
  const sorted = [...pages].sort((a, b) => a - b);
  const items: (number | '...')[] = [];
  sorted.forEach((p, i) => {
    if (i > 0 && p - sorted[i - 1] > 1) items.push('...');
    items.push(p);
  });
  return items;
}

/** `<nav class="pager">` inner HTML for one page of results. Every link is a
 *  real `/news/?...` URL, so paging works without JS; the page script
 *  intercepts plain clicks and fetches in place. */
export function newsPagerHtml(next: NewsParams, meta: ApiPageMeta): string {
  if (meta.total_pages <= 1) return '';
  const href = (page: number) => esc(newsHrefFor({ ...next, page }, true));
  const parts: string[] = [];
  parts.push(
    next.page > 1
      ? `<a href="${href(next.page - 1)}">Prev</a>`
      : `<span class="disabled" aria-disabled="true">Prev</span>`,
  );
  for (const item of pageItems(next.page, meta.total_pages)) {
    if (item === '...') {
      parts.push(`<span class="gap">...</span>`);
    } else {
      parts.push(
        `<a href="${href(item)}"${item === next.page ? ' aria-current="page"' : ''}>${item}</a>`,
      );
    }
  }
  parts.push(
    next.page < meta.total_pages
      ? `<a href="${href(next.page + 1)}">Next</a>`
      : `<span class="disabled" aria-disabled="true">Next</span>`,
  );
  return parts.join('');
}
