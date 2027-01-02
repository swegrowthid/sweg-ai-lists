# Repository Guidelines

## Project Overview

- `swegai`: community catalog of AI posts. Posts live in the API database (Go + Supabase), not in this repo.
- A "post" is a user-submitted entry: title, one category (plus optional derivative), and 1-20 items (markdown, text, link, or file).
- Static Astro 7 site. Visual style is a port of skillbay.sh: plain links, gray hairlines, tables, no decoration.

## Architecture & Data Flow

```text
GET /posts (Go API; author_username via JOIN users at read time)
  -> fetchPosts() in src/lib/api.ts (zod PostSchema at the edge)
  -> postToRow(post) -> rows, sorted newest-first in each page
  -> EntryRows.astro (one table markup for all lists)
  -> static HTML in dist/ + client-side refresh on home
```

- Post rows come from the API only. The old local `src/content/entries` mock catalog is deleted; do not reintroduce content collections.
- `author_username` is optional in `PostSchema` (older servers omit it); `postToRow` falls back to `author_id.slice(0, 8)`.
- The only client-side JS: the target switch in the search form (home + `/search`), the filters on `/skill`, the `/entry/?s=` detail mount (`src/lib/postDetail.ts`, also mounted by `404.astro`), the API refresh on home, `/skill`, and `/s/` category pages, the `/news` controller (vanilla TS: debounced search, lens chips, source select, pager, URL state, degraded fallback), the React island on `/tools` (one request per page; URL carries `q`/`group`/`indonesian`/`sort`/`order`/`page`), the `/submit` + `/edit/?s=` post forms, and the account pages (`/login`, `/register`, `/profile`, `/change-password`). Everything else is server-rendered.
- `/skill` is prerendered: it ships all API post rows with `data-*` filter keys and filters in the browser. Do not add SSR for this. `/search` is only the search form; it sends the query to `/skill`, `/tools`, or `/news`.

## Key Directories

```text
src/pages/index.astro     home: sidebar + newest table
src/pages/s/[slug].astro  category listing (paths generated from CATEGORIES)
src/pages/entry/[slug].astro  detail shell (.posting layout, body client-rendered by postDetail.ts)
src/pages/search.astro    search form only (SearchHero)
src/pages/skill.astro     skills list: category chips + live search over prerendered rows
src/pages/news.astro      AI News Digest - prerenders page 1; vanilla controller pages/filters server-side (URL carries q/group/source/page); date-grouped rows, external links, no detail page; 7-day podcast video preview grid links to YouTube
src/pages/tools.astro     AI tools catalog - prerenders page 1 (rows + count + pager); ToolsList island pages server-side from the DB-backed /tools API
src/components/           EntryRows (list table), ToolsList.tsx (React island: server-paged tools table, chip filters, debounced search)
src/layouts/Base.astro    masthead, topnav, footer, global stylesheet
src/data/site.ts          SITE, CATEGORIES, CATEGORY_NAME, NAV - single source of truth
src/styles/style.css      the whole design system, no framework
```

## Development Commands

```sh
bun install
bun run dev        # dev server at localhost:4321
bun run build      # static build to dist/
bun run preview    # serve the build
bunx astro check   # type check, must be 0 errors
```

## Code Conventions & Common Patterns

- Category slugs come from `CATEGORIES` in `src/data/site.ts` only. Display a name with `CATEGORY_NAME[slug] ?? slug`.
- Sort and filter in the page, never in `EntryRows.astro`. The component takes a ready `rows` array of `ApiRow`: `{ url, title, summary, category, author, date, attrs }`. Posts go through `postListRows` in `src/lib/posts.ts`.
- Every list uses one cell order: main, category, author, date, votes (tools only). Use the `.col-*` classes on the `<th>` cells.
- A filter chip count must equal the rows a click on that chip shows, with the other active filters kept. The API has no facet endpoint, so `/tools` and `/news` read `meta.total` from `per_page=1` requests.
- Dates: `toLocaleDateString("en-US", { month: "short", day: "numeric" })`; `newsDate` adds the year for prior-year items.
- CSS vocabulary is shared, from the skillbay port: `.rows`, `.filter-panel`, `.facet`, `.chip`, `.list-meta`, `.filter-pill`, `.box`, `.attrs`, `.muted`, `.small`, `.posting`, `.form`, `.pager`. `.linkbutton` (a button that renders as a link) is a local addition. Reuse these; do not invent parallel classes.
- React is the only client framework, via `@astrojs/react`, and only for the `/tools` island (`src/components/ToolsList.tsx`). No Tailwind, no UI libraries. Other interaction uses vanilla inline `<script>`.
- Relative imports: two levels from `src/pages/x.astro` (`../layouts/`), three levels from `src/pages/x/y.astro` (`../../layouts/`). This was the one build breaker; check it first.
- Add a post: logged-in users submit at `/submit` (POST /posts, Bearer). The owner edits at `/edit/?s=` (PUT /posts/{slug}) or deletes on the detail view (DELETE /posts/{slug}); the API answers 403 for non-owners. There is no file-based content.

## Important Files

- `src/lib/api.ts`: zod schemas, fetchers, and mappers (`postToRow`). Wire fields change here first; the backend `api/openapi.yaml` is the contract source. News paging goes through `fetchNewsPage`/`fetchNewsSources`, which also accept the legacy bare-array response during deploy windows. Podcast video previews come from `fetchNewsVideos` (`GET /news/videos`, rolling 7-day window).
- `src/data/site.ts`: brand text, categories, nav. Rename here, not in pages.
- `src/layouts/Base.astro`: every page renders through it. `crumb` prop adds a breadcrumb segment.
- `src/styles/style.css`: design tokens (link `#0000ee`, accent `#551a8b`, green `#060`, 980px column, 600px breakpoint).

## Runtime/Tooling Preferences

- Bun is the package manager and script runner. Node >= 22.12.
- TypeScript is pinned to 6.x: `astro check` cannot load the TS 7 native compiler. Do not upgrade `typescript` past 6 without testing `bunx astro check`.
- `@astrojs/check` is a devDependency; `astro check` needs it.

## Testing & QA

- No unit test framework. The gate is: `bunx astro check` (0 errors) + `bun run build` (all pages generate) + a browser smoke test of home, one category, one detail, one search query.
- Malformed API rows are dropped by zod at the edge (`toRows`). Fix `PostSchema` only when the wire contract changed (`api/openapi.yaml` in the backend repo is the source of truth).
- Verify search filtering with query params (`/skill/?q=mcp&category=coding`) in a real browser; the filter logic is client-side.
