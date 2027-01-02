/** Single import point for the sweg-ai API. Pages call these functions and render
 *  the result; no page hand-rolls fetch, headers, timeouts, or error text.
 *  Nothing here touches the DOM - shapes in, rows out. */

import { z } from 'astro/zod';
import { CATEGORY_NAME } from '../data/site';
import { markdownToPlainText } from './markdown';

/** Build-time override: `PUBLIC_SWEG_API_BASE=http://127.0.0.1:8080 bun run build`.
 *  Defaults to the live host so the static build works with no env set.
 *  In `astro dev` the browser calls same-origin `/api` instead - the dev
 *  server proxies it to this base (see astro.config.mjs), so localhost
 *  never hits the API's CORS allowlist. Server-side code always uses the
 *  absolute base: Node fetch needs a full URL. */
export const API_BASE =
  !import.meta.env.SSR && import.meta.env.DEV
    ? '/api'
    : (import.meta.env?.PUBLIC_SWEG_API_BASE as string | undefined)?.replace(/\/+$/, '') ||
      'https://api.ai-sweg.my.id';

/** Every request is aborted after this long. Pages treat any throw as "API
 *  unavailable" and render an empty list, so a slow or dead API can never
 *  hang the build. */
const TIMEOUT_MS = 8000;

/** An HTTP response the API refused, or a body that does not match the spec.
 *  `status` is 0 for the latter, so callers can tell "server said no" from
 *  "server answered garbage" without a second error type. */
export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message || `HTTP ${status}`);
    this.name = 'ApiError';
    this.status = status;
  }
}

// --- response shapes ---------------------------------------------------------
// The wire format is a remote contract, so each schema below is parsed once at
// the boundary and the exported interfaces are that schema's output type - see
// `toRows` / `toOne` for what happens when a response does not match.

const CategorySchema = z.object({
  id: z.string(),
  slug: z.string(),
  name: z.string(),
  /** Null for top-level categories; the parent's slug for derivatives (max two levels). */
  parent_slug: z.string().nullable().optional(),
  created_at: z.string(),
  updated_at: z.string(),
});

const PostItemSchema = z.object({
  id: z.string(),
  position: z.number(),
  /** The full post body (markdown), byte-exact. A post carries exactly one
   *  item at position 0. */
  value: z.string(),
});

const PostSchema = z.object({
  id: z.string(),
  slug: z.string(),
  title: z.string(),
  author_id: z.string(),
  /** Display name of the author, resolved from the users table at read time.
   *  Optional only for tolerance: a response without one falls back to the
   *  author_id prefix in `postToRow`. */
  author_username: z.string().optional(),
  categories: z.array(CategorySchema),
  /** Sent by POST /posts and GET /posts/{slug}; the list endpoint omits it. */
  items: z.array(PostItemSchema).optional(),
  created_at: z.string(),
  updated_at: z.string(),
});

const NewsSchema = z.object({
  id: z.string(),
  title: z.string(),
  /** External link to the source post; news has no local detail page. */
  url: z.string(),
  /** May be the empty string - rows then render title only. */
  summary: z.string(),
  /** Display name of the source feed the item came from. Optional only for
   *  tolerance: a server without it falls back to NEWS_SOURCE in news.ts. */
  source: z.string().optional(),
  /** Lens group the source belongs to (lab, press, research, digest).
   *  Optional only for tolerance: older servers omit it. */
  group: z.string().optional(),
  /** UTC instant the source published the item; feeds carry real times,
   *  the HTML listing carries midnight UTC of the card date. */
  published_at: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

const NewsSourceSchema = z.object({
  /** Display name, same value the `source` filter accepts. */
  name: z.string(),
  /** Lens group this source belongs to. */
  group: z.string(),
  /** Rows stored for this source. */
  count: z.number(),
});

const NewsVideoSchema = z.object({
  id: z.string(),
  /** 11-character YouTube video id; link and thumbnail are derived from it. */
  youtube_id: z.string().regex(/^[A-Za-z0-9_-]{11}$/),
  title: z.string(),
  /** Display name of the channel from the backend registry. */
  channel: z.string(),
  /** UTC instant the video was published on YouTube. */
  published_at: z.string(),
});

const ToolSchema = z.object({
  /** Source-table id, PREFIX-NNN: P = providers, CA = coding-agents, ADE = ade,
   *  PA = personal-agents. */
  id: z.string(),
  category: z.string(),
  name: z.string(),
  /** Empty string when the source cell is not a link. */
  website: z.string(),
  website_label: z.string(),
  status: z.string(),
  /** YYYY-MM-DD calendar date from the source table, or raw text if exotic. */
  updated: z.string(),
  /** True when an Indonesian creator or company made the tool. Curated in
   *  the server database; the daily markdown sync never overwrites it.
   *  Default false so rows from a pre-flag server still parse. */
  is_indonesian_creator: z.boolean().default(false),
  /** Providers only. */
  top_up: z.boolean().optional(),
  subscribe: z.boolean().optional(),
  min_spend: z.string().optional(),
  /** ADE only: entries from the source "AI Features" cell. */
  ai_features: z.array(z.string()).optional(),
  /** Total votes the tool has. Always present, minimum 0. */
  votes: z.number(),
  /** True when the caller's token already voted this tool; false for
   *  anonymous or invalid tokens. */
  voted: z.boolean(),
});

/** What POST/DELETE /tools/{id}/votes answer: the row's fresh count and the
 *  caller's vote state after the operation. Apply it verbatim - no optimistic
 *  counting beside the server's. */
const VoteResultSchema = z.object({
  tool_id: z.string(),
  votes: z.number(),
  voted: z.boolean(),
});

const ToolCategorySchema = z.object({
  slug: z.string(),
  name: z.string(),
  prefix: z.string(),
  source_file: z.string(),
  source_url: z.string(),
  count: z.number(),
});

/** Paging metadata the server applies to a list page. */
const PageMetaSchema = z.object({
  /** 1-based page number being served. */
  page: z.number(),
  /** Page size the server applied, after its own cap. */
  per_page: z.number(),
  /** Rows matching the filter across every page. */
  total: z.number(),
  /** Pages `total` makes at `per_page`; 0 when nothing matched. */
  total_pages: z.number(),
});

const ToolListSchema = z.object({
  /** Rows are parsed one by one in fetchTools, so a single bad row never
   *  costs the client the whole page. */
  data: z.array(z.unknown()),
  meta: PageMetaSchema,
});

const NewsListSchema = z.object({
  /** Same per-row tolerance as ToolList: one bad row never sinks the page. */
  data: z.array(z.unknown()),
  meta: PageMetaSchema,
});

const TokenPairSchema = z.object({
  access_token: z.string(),
  token_type: z.string(),
  expires_in: z.number(),
  refresh_token: z.string(),
  refresh_expires_in: z.number(),
});

/** The magic link request always answers this one generic message, whether or
 *  not the email is registered. */
const MagicLinkResponseSchema = z.object({
  message: z.string(),
});

const UserSchema = z.object({
  id: z.string(),
  username: z.string(),
  email: z.string(),
  created_at: z.string(),
  updated_at: z.string(),
});

export type ApiCategory = z.infer<typeof CategorySchema>;
export type ApiPostItem = z.infer<typeof PostItemSchema>;
export type ApiPost = z.infer<typeof PostSchema>;
export type ApiNews = z.infer<typeof NewsSchema>;
export type ApiNewsSource = z.infer<typeof NewsSourceSchema>;
export type ApiNewsVideo = z.infer<typeof NewsVideoSchema>;
export type ApiTool = z.infer<typeof ToolSchema>;
export type ApiToolCategory = z.infer<typeof ToolCategorySchema>;
export type ApiPageMeta = z.infer<typeof PageMetaSchema>;
export type ApiVoteResult = z.infer<typeof VoteResultSchema>;

/** One page of tools plus the paging metadata for the rest. */
export interface ApiToolPage {
  data: ApiTool[];
  meta: ApiPageMeta;
}

/** One page of news plus the paging metadata for the rest. */
export interface ApiNewsPage {
  data: ApiNews[];
  meta: ApiPageMeta;
}
export type TokenPair = z.infer<typeof TokenPairSchema>;
export type ApiUser = z.infer<typeof UserSchema>;

const UserProfileSchema = UserSchema.extend({
  providers: z.array(z.string()),
});

export type ApiUserProfile = z.infer<typeof UserProfileSchema>;

// --- request shapes ----------------------------------------------------------
// Built here, never parsed from a response, so they are plain types.

export interface CreateCategoryInput {
  slug: string;
  name: string;
}

export interface CreatePostInput {
  /** Optional - the API generates one from the title when omitted. */
  slug?: string;
  title: string;
  /** Slug of an existing category - top-level or one of its derivatives. */
  category: string;
  /** Optional derivative slug; must be a child of `category`. */
  derivative?: string;
  /** The full post body (markdown), byte-exact, max 64 KiB. */
  value: string;
}

/** PUT /posts/{slug} body - the create fields minus `slug`, which is
 *  immutable and lives in the path only. */
export interface UpdatePostInput {
  title: string;
  /** Slug of an existing category - top-level or one of its derivatives. */
  category: string;
  /** Optional derivative slug; must be a child of `category`. */
  derivative?: string;
  /** The full post body (markdown), byte-exact, max 64 KiB. */
  value: string;
}

/** A row shaped for EntryRows.astro: `{ url, title, summary, category, author, date, attrs }`. */
export interface ApiRow {
  url: string;
  title: string;
  summary: string;
  category: string;
  /** Display text for the category cell; defaults to CATEGORY_NAME/category. */
  categoryLabel?: string;
  /** Overrides the default `/s/<category>` link - news points at `/news`. */
  categoryHref?: string;
  author: string;
  date: string;
  attrs: Record<string, string>;
}

export type FetchLike = typeof fetch;

export interface ApiFetchOptions extends Omit<RequestInit, 'body'> {
  /** Object bodies are JSON-encoded; a string body is sent as-is. */
  body?: unknown;
  /** Bearer token for the endpoints that need one. */
  token?: string;
  /** Injected in place of the global fetch - lets callers and tests drive responses. */
  fetchImpl?: FetchLike;
}

/** DESIGN: fetch then map. This is the only function that talks to the network.
 *  - the path is joined exactly: `API_BASE + '/' + path`, never a trailing slash
 *  - non-2xx -> ApiError carrying the server's text/plain message
 *  - 204 -> undefined (logout carries no body)
 *  - a caller signal is combined with the deadline instead of replacing it
 *  - a timeout aborts with a TimeoutError DOMException, a dead socket fails
 *    with a TypeError, and malformed JSON throws a SyntaxError: all three
 *    propagate untouched so callers can tell them apart from an ApiError
 *  Nothing here is Node-only, so a bundled browser script can call it too. */
export async function apiFetch<T>(path: string, opts: ApiFetchOptions = {}): Promise<T> {
  const { token, fetchImpl = fetch, body, signal, headers: initHeaders, ...init } = opts;
  const url = `${API_BASE}/${path.replace(/^\/+|\/+$/g, '')}`;
  const headers = new Headers(initHeaders);
  const json = body !== undefined && typeof body !== 'string' && !(body instanceof URLSearchParams);
  if (json && !headers.has('content-type')) headers.set('content-type', 'application/json');
  if (token) headers.set('authorization', `Bearer ${token}`);
  const deadline = AbortSignal.timeout(TIMEOUT_MS);

  const res = await fetchImpl(url, {
    ...init,
    headers,
    body: json ? JSON.stringify(body) : (body as BodyInit | undefined),
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });

  if (!res.ok) throw new ApiError(res.status, (await res.text()).trim());
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** A list endpoint keeps only the rows that match its schema: one malformed
 *  post must not take down a page that can still render the other rows. */
function toRows<T>(schema: z.ZodType<T>, raw: unknown, where: string): T[] {
  if (!Array.isArray(raw)) throw new ApiError(0, `unexpected response shape from ${where}`);
  return raw.flatMap((row) => {
    const parsed = schema.safeParse(row);
    return parsed.success ? [parsed.data] : [];
  });
}

/** A detail endpoint returns exactly one row, so a mismatch is an error. */
function toOne<T>(schema: z.ZodType<T>, raw: unknown, where: string): T {
  const parsed = schema.safeParse(raw);
  if (!parsed.success) throw new ApiError(0, `unexpected response shape from ${where}`);
  return parsed.data;
}

// --- reads -------------------------------------------------------------------

export async function fetchCategories(fetchImpl?: FetchLike): Promise<ApiCategory[]> {
  return toRows(CategorySchema, await apiFetch<unknown>('/categories', { fetchImpl }), '/categories');
}

export interface PostQuery {
  /** Category slug. */
  category?: string;
  /** Case-insensitive substring of the title. */
  q?: string;
}

export async function fetchPosts(query: PostQuery = {}, fetchImpl?: FetchLike): Promise<ApiPost[]> {
  const params = new URLSearchParams();
  if (query.category) params.set('category', query.category);
  if (query.q) params.set('q', query.q);
  const search = params.toString();
  const path = search ? `/posts?${search}` : '/posts';
  return toRows(PostSchema, await apiFetch<unknown>(path, { fetchImpl }), '/posts');
}

export async function fetchPost(slug: string, fetchImpl?: FetchLike): Promise<ApiPost> {
  const path = `/posts/${encodeURIComponent(slug)}`;
  return toOne(PostSchema, await apiFetch<unknown>(path, { fetchImpl }), path);
}

export interface NewsQuery {
  /** Case-insensitive substring over title, summary, and source. */
  q?: string;
  /** Lens group: lab, press, research, or digest. */
  group?: string;
  /** Exact source display name; unknown names answer an empty page. */
  source?: string;
  /** 1-based page number. */
  page?: number;
  /** Rows per page. The API caps this at 100. */
  perPage?: number;
}

/** One page of news, newest `published_at` first. The server does the
 *  searching, grouping, source filtering, and paging; `meta` counts every
 *  row the filter matches. `signal` cancels a request a newer one replaced.
 *  A pre-paging server that still answers a bare array degrades to one
 *  unfiltered page, so the deploy window cannot break the page. */
export async function fetchNewsPage(
  query: NewsQuery = {},
  fetchImpl?: FetchLike,
  signal?: AbortSignal,
): Promise<ApiNewsPage> {
  const params = new URLSearchParams();
  if (query.q) params.set('q', query.q);
  if (query.group) params.set('group', query.group);
  if (query.source) params.set('source', query.source);
  if (query.page && query.page > 1) params.set('page', String(query.page));
  if (query.perPage) params.set('per_page', String(query.perPage));
  const search = params.toString();
  const path = search ? `/news?${search}` : '/news';
  const raw = await apiFetch<unknown>(path, { fetchImpl, signal });
  if (Array.isArray(raw)) {
    const data = toRows(NewsSchema, raw, '/news');
    return {
      data,
      meta: { page: 1, per_page: data.length, total: data.length, total_pages: data.length > 0 ? 1 : 0 },
    };
  }
  const parsed = toOne(NewsListSchema, raw, '/news');
  return { data: toRows(NewsSchema, parsed.data, '/news'), meta: parsed.meta };
}

/** Every registered news source with its lens group and stored row count,
 *  in registry order. Drives the source select and the lens chip counts. */
export async function fetchNewsSources(fetchImpl?: FetchLike): Promise<ApiNewsSource[]> {
  return toRows(NewsSourceSchema, await apiFetch<unknown>('/news/sources', { fetchImpl }), '/news/sources');
}

/** Podcast videos published in the last seven days, newest first. The
 *  backend already restricts the window; the client filters again when it
 *  renders so a stale snapshot never shows an older upload. */
export async function fetchNewsVideos(fetchImpl?: FetchLike, signal?: AbortSignal): Promise<ApiNewsVideo[]> {
  return toRows(NewsVideoSchema, await apiFetch<unknown>('/news/videos', { fetchImpl, signal }), '/news/videos');
}

export interface ToolQuery {
  /** Group name: all, provider, coding-agent, ade or personal-agent. The source
   *  slugs and id prefixes (providers, coding-agents, p, ca, ...) resolve to the
   *  same rows. */
  group?: string;
  /** Older spelling of `group`; the API still reads it. */
  category?: string;
  /** Only tools flagged as made by an Indonesian creator. */
  indonesian?: boolean;
  /** Case-insensitive substring of name, website label, status, min spend,
   *  and AI features. */
  q?: string;
  /** Sort key: `name`, `updated` or `votes`. Empty keeps the source order.
   *  `votes` defaults to `desc` when `order` is omitted. */
  sort?: string;
  /** Sort direction, `asc` or `desc`. Only read when `sort` is set. */
  order?: string;
  /** 1-based page number. */
  page?: number;
  /** Rows per page. The API rejects anything above 100. */
  perPage?: number;
}

/** One page of tools. The server does the grouping, searching,
 *  sorting and paging; `meta` counts every row the filter matches, not just
 *  this page, so a caller can drive a pager without a second request.
 *  `signal` cancels a request a newer one replaced. */
export async function fetchTools(
  query: ToolQuery = {},
  fetchImpl?: FetchLike,
  signal?: AbortSignal,
  token?: string,
): Promise<ApiToolPage> {
  const params = new URLSearchParams();
  if (query.group) params.set('group', query.group);
  if (query.category) params.set('category', query.category);
  if (query.indonesian) params.set('indonesian', 'true');
  if (query.q) params.set('q', query.q);
  if (query.sort) params.set('sort', query.sort);
  if (query.order) params.set('order', query.order);
  if (query.page) params.set('page', String(query.page));
  if (query.perPage) params.set('per_page', String(query.perPage));
  const search = params.toString();
  const path = search ? `/tools?${search}` : '/tools';
  // The Bearer is optional here: with a live token the rows' `voted` flags
  // come back personalized; the API treats a missing or dead token as
  // anonymous and still answers 200.
  const raw = toOne(ToolListSchema, await apiFetch<unknown>(path, { fetchImpl, signal, token }), '/tools');
  return { data: toRows(ToolSchema, raw.data, '/tools'), meta: raw.meta };
}

/** One vote per user per tool; a repeat POST is an idempotent 200 with the
 *  same VoteResult body as a fresh 201. */
export async function voteTool(id: string, token: string, fetchImpl?: FetchLike): Promise<ApiVoteResult> {
  const path = `/tools/${encodeURIComponent(id)}/votes`;
  return toOne(VoteResultSchema, await apiFetch<unknown>(path, { method: 'POST', token, fetchImpl }), path);
}

/** Idempotent: always 200 with the latest VoteResult, vote or not. */
export async function unvoteTool(id: string, token: string, fetchImpl?: FetchLike): Promise<ApiVoteResult> {
  const path = `/tools/${encodeURIComponent(id)}/votes`;
  return toOne(VoteResultSchema, await apiFetch<unknown>(path, { method: 'DELETE', token, fetchImpl }), path);
}

export async function fetchToolCategories(fetchImpl?: FetchLike): Promise<ApiToolCategory[]> {
  return toRows(ToolCategorySchema, await apiFetch<unknown>('/tools/categories', { fetchImpl }), '/tools/categories');
}

export async function fetchUsers(token: string, fetchImpl?: FetchLike): Promise<ApiUser[]> {
  return toRows(UserSchema, await apiFetch<unknown>('/users', { token, fetchImpl }), '/users');
}

/** Own profile plus linked providers. Array is never null. */
export async function fetchCurrentProfile(token: string, fetchImpl?: FetchLike): Promise<ApiUserProfile> {
  const profile = toOne(
    UserProfileSchema,
    await apiFetch<unknown>('/users/me', { token, fetchImpl }),
    '/users/me',
  );
  if (!Array.isArray(profile.providers)) profile.providers = [];
  return profile;
}

/** Removes one linked provider. 204 on success. */
export async function unlinkIdentity(provider: string, token: string, fetchImpl?: FetchLike): Promise<void> {
  const path = `/users/me/identities/${encodeURIComponent(provider)}`;
  await apiFetch<void>(path, { method: 'DELETE', token, fetchImpl });
}

// --- auth --------------------------------------------------------------------

export async function login(identifier: string, password: string, fetchImpl?: FetchLike): Promise<TokenPair> {
  return toOne(
    TokenPairSchema,
    await apiFetch<unknown>('/auth/login', { method: 'POST', body: { identifier, password }, fetchImpl }),
    '/auth/login',
  );
}

const MAGIC_NEXT_KEY = 'swe-ai-magic-next';

/** Stash the post-login destination for the magic-link flow. Last write
 *  wins; a storage failure is non-fatal — verification then falls back to '/'.
 *  The stored value is a raw NextCandidate, re-validated by the guard chain
 *  at navigation time. */
export function writeMagicNext(next: string): void {
  try {
    localStorage.setItem(MAGIC_NEXT_KEY, next);
  } catch {
    // storage unavailable — the flow degrades to '/' by design
  }
}

/** Read the stashed destination without consuming it (for back-links). */
export function peekMagicNext(): string | null {
  try {
    return localStorage.getItem(MAGIC_NEXT_KEY);
  } catch {
    return null;
  }
}

/** Read + delete the stash exactly once. Absent or unreadable → '/'. */
export function consumeMagicNext(): string {
  try {
    const value = localStorage.getItem(MAGIC_NEXT_KEY);
    localStorage.removeItem(MAGIC_NEXT_KEY);
    return value ?? '/';
  } catch {
    return '/';
  }
}

/** Requests a one-time login link. The reply is the same generic message for
 *  every syntactically valid email, so the page cannot reveal registration. */
export async function requestMagicLink(email: string, next: string = '/', fetchImpl?: FetchLike): Promise<string> {
  writeMagicNext(next);
  const response = toOne(
    MagicLinkResponseSchema,
    await apiFetch<unknown>('/auth/magic-link', { method: 'POST', body: { email }, fetchImpl }),
    '/auth/magic-link',
  );
  return response.message;
}

/** Exchanges a one-time link token for the same pair /auth/login returns. */
export async function verifyMagicLink(token: string, fetchImpl?: FetchLike): Promise<TokenPair> {
  return toOne(
    TokenPairSchema,
    await apiFetch<unknown>('/auth/magic-link/verify', { method: 'POST', body: { token }, fetchImpl }),
    '/auth/magic-link/verify',
  );
}

/** Trades a swegrowth.id (Supabase) access token for this site's pair. */
export async function exchangeSupabase(accessToken: string, fetchImpl?: FetchLike): Promise<TokenPair> {
  return toOne(
    TokenPairSchema,
    await apiFetch<unknown>('/auth/supabase', { method: 'POST', body: { access_token: accessToken }, fetchImpl }),
    '/auth/supabase',
  );
}

export async function register(
  username: string,
  email: string,
  password: string,
  fetchImpl?: FetchLike,
): Promise<ApiUser> {
  return toOne(
    UserSchema,
    await apiFetch<unknown>('/users/register', { method: 'POST', body: { username, email, password }, fetchImpl }),
    '/users/register',
  );
}

/** Rotates the refresh token; the old one dies immediately. */
export async function refresh(refreshToken: string, fetchImpl?: FetchLike): Promise<TokenPair> {
  return toOne(
    TokenPairSchema,
    await apiFetch<unknown>('/auth/refresh', { method: 'POST', body: { refresh_token: refreshToken }, fetchImpl }),
    '/auth/refresh',
  );
}

/** Revokes the refresh token. Responds 204, so there is nothing to return. */
export async function logout(refreshToken: string, fetchImpl?: FetchLike): Promise<void> {
  await apiFetch<void>('/auth/logout', { method: 'POST', body: { refresh_token: refreshToken }, fetchImpl });
}

/** Changes the password; the API revokes all refresh tokens. Responds 204.
 *  First password for oauth-first users: pass empty currentPassword. */
export async function updatePassword(
  currentPassword: string,
  newPassword: string,
  token: string,
  fetchImpl?: FetchLike,
): Promise<void> {
  await apiFetch<void>('/users/password', {
    method: 'PUT',
    body: { current_password: currentPassword, new_password: newPassword },
    token,
    fetchImpl,
  });
}

// --- writes ------------------------------------------------------------------

export async function createPost(input: CreatePostInput, token: string, fetchImpl?: FetchLike): Promise<ApiPost> {
  return toOne(
    PostSchema,
    await apiFetch<unknown>('/posts', { method: 'POST', body: input, token, fetchImpl }),
    '/posts',
  );
}

/** Owner-only: the API answers 403 for someone else's post. 200 carries the
 *  fresh Post - the slug cannot change, so the path is the whole identity. */
export async function updatePost(
  slug: string,
  input: UpdatePostInput,
  token: string,
  fetchImpl?: FetchLike,
): Promise<ApiPost> {
  const path = `/posts/${encodeURIComponent(slug)}`;
  return toOne(PostSchema, await apiFetch<unknown>(path, { method: 'PUT', body: input, token, fetchImpl }), path);
}

/** Owner-only: the API answers 403 for someone else's post. 204, nothing back. */
export async function deletePost(slug: string, token: string, fetchImpl?: FetchLike): Promise<void> {
  const path = `/posts/${encodeURIComponent(slug)}`;
  await apiFetch<void>(path, { method: 'DELETE', token, fetchImpl });
}

export async function createCategory(
  input: CreateCategoryInput,
  token: string,
  fetchImpl?: FetchLike,
): Promise<ApiCategory> {
  return toOne(
    CategorySchema,
    await apiFetch<unknown>('/categories', { method: 'POST', body: input, token, fetchImpl }),
    '/categories',
  );
}

// --- mappers -----------------------------------------------------------------
// Pure: a parsed post in, what a row renders out. No fetch, no DOM.

const SUMMARY_MAX = 140;

/** Opening of the post body as plain text, otherwise the title. Runs of
 *  whitespace collapse so a snippet of body text reads as one line. */
export function postSummary(post: ApiPost): string {
  const text = markdownToPlainText(post.items?.[0]?.value ?? '');
  if (!text) return post.title;
  if (text.length <= SUMMARY_MAX) return text;
  const cut = text.slice(0, SUMMARY_MAX + 1);
  const wordEnd = cut.lastIndexOf(' ');
  return `${cut.slice(0, wordEnd > 0 ? wordEnd : SUMMARY_MAX)}…`;
}

/** "Sep 26" - the same format every list row uses. */
export function postDate(post: ApiPost): string {
  const created = new Date(post.created_at);
  if (Number.isNaN(+created)) return '';
  return created.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

/** Posts must carry a category, but a sparse response should render as
 *  "uncategorized" rather than as an empty `/s/` link. */
const UNCATEGORIZED = 'uncategorized';

/** An API post as an EntryRows row. The category cell follows the site rule (curated name, else the API's own name,
 *  else the slug) so the label cannot drift from the /s/ page heading. The
 *  author cell prefers the username; a response without one degrades to the
 *  short author id rather than to a blank cell. */
export function postToRow(post: ApiPost): ApiRow {
  const summary = postSummary(post);
  const category = post.categories[0]?.slug ?? UNCATEGORIZED;
  return {
    url: `/entry/?s=${encodeURIComponent(post.slug)}`,
    title: post.title,
    summary,
    category,
    categoryLabel: CATEGORY_NAME[category] ?? post.categories[0]?.name ?? category,
    author: post.author_username?.trim() || post.author_id.slice(0, 8),
    date: postDate(post),
    attrs: {
      'data-category': category,
      'data-text': `${post.title} ${summary}`.toLowerCase(),
    },
  };
}

/** `published_at` is a UTC calendar date at worst: pin UTC so the rendered
 *  "Sep 27" cannot shift a day between server build and browser timezone.
 *  Prior-year items carry the year so old links stay unambiguous. */
export function newsDate(entry: Pick<ApiNews, 'published_at'>, now: Date = new Date()): string {
  const published = new Date(entry.published_at);
  if (Number.isNaN(+published)) return '';
  const options: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric', timeZone: 'UTC' };
  if (published.getUTCFullYear() !== now.getUTCFullYear()) options.year = 'numeric';
  return published.toLocaleDateString('en-US', options);
}

/** Rows written before the source column existed all came from this listing,
 *  so an absent `source` on the wire means this display name. */
export const NEWS_SOURCE = 'zainfathoni.com';

/** `updated` is a YYYY-MM-DD calendar date: pin UTC like newsDate. Exotic
 *  formats the parser cannot read fall back to the raw source text. */
export function toolDate(tool: ApiTool): string {
  const parsed = new Date(tool.updated);
  if (Number.isNaN(+parsed)) return tool.updated;
  return parsed.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

/** Domain line under the name: the site label, then whatever the category's
 *  extra columns say (provider terms, ADE feature list). */
export function toolSummary(tool: ApiTool): string {
  const parts = [tool.website_label];
  if (tool.is_indonesian_creator) parts.push('Indonesian creator');
  if (tool.top_up) parts.push('top up');
  if (tool.subscribe) parts.push('subscribe');
  if (tool.min_spend) parts.push(`min ${tool.min_spend}`);
  if (tool.ai_features?.length) parts.push(tool.ai_features.join(', '));
  return parts.filter(Boolean).join(' · ');
}

/** Display names for the fixed tool categories (slug -> label). The /tools
 *  filter is hardcoded to these plus "all". */
export const TOOL_CATEGORY_NAME: Record<string, string> = {
  providers: 'Providers',
  'coding-agents': 'Coding Agents',
  ade: 'Dev Environments',
  'personal-agents': 'Personal AI Agents',
};

/** Group query value for each source category slug. The API reads a slug and a
 *  short group name alike; the /tools URL and its select use the short one. */
export const TOOL_GROUP_VALUE: Record<string, string> = {
  providers: 'provider',
  'coding-agents': 'coding-agent',
  ade: 'ade',
  'personal-agents': 'personal-agent',
};

/** A tool as an EntryRows row. Title links out to the tool's website; the
 *  category slot links back to `/tools` pre-filtered to that group. */
export function toolToRow(tool: ApiTool, categoryLabel?: string): ApiRow {
  const summary = toolSummary(tool);
  return {
    url: tool.website,
    title: tool.name,
    summary,
    category: tool.category,
    categoryLabel,
    categoryHref: `/tools/?group=${encodeURIComponent(TOOL_GROUP_VALUE[tool.category] ?? tool.category)}`,
    author: tool.status,
    date: toolDate(tool),
    attrs: {
      'data-tool-id': tool.id,
      'data-category': tool.category,
      'data-text': tool.name.toLowerCase(),
    },
  };
}
