import { useEffect, useMemo, useRef, useState, type MouseEvent, type SyntheticEvent } from 'react';
import {
  ApiError,
  fetchTools,
  toolToRow,
  unvoteTool,
  voteTool,
  TOOL_CATEGORY_NAME,
} from '../lib/api';
import type { ApiPageMeta, ApiRow, ApiTool } from '../lib/api';
import { revealPressedChip } from '../lib/chips';
import { ensurePair, handleExpiredSession, isTokenExpired, storedPair } from '../lib/session';
import {
  DEFAULT_TOOL_PARAMS,
  TOOL_GROUPS,
  TOOL_PAGE_SIZE,
  TOOL_PATH,
  TOOL_SORT_OPTIONS,
  activeToolFilters,
  fetchToolFacetCounts,
  normalizeToolGroup,
  normalizeToolSort,
  readToolParams,
  sameToolParams,
  toolApiQuery,
  toolGroupMeta,
  toolHrefFor,
  toolPageItems,
  toolResultRange,
} from '../lib/toolsFilter';
import type { ActiveToolFilter, ToolGroupValue, ToolParams, ToolSortValue } from '../lib/toolsFilter';

const SEARCH_DEBOUNCE_MS = 250;

type LoadStatus = 'ready' | 'degraded';

function isPlainLeftClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return !(
    event.defaultPrevented ||
    event.button !== 0 ||
    event.metaKey ||
    event.ctrlKey ||
    event.shiftKey ||
    event.altKey
  );
}

function ThumbUpIcon() {
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" focusable="false">
      <path d="M1 21h4V9H1v12zm22-11c0-1.1-.9-2-2-2h-6.31l.95-4.57.03-.32c0-.41-.17-.79-.44-1.06L14.17 1 7.59 7.59A1.99 1.99 0 0 0 7 9v10c0 1.1.9 2 2 2h9c.83 0 1.54-.5 1.84-1.22l3.02-7.05c.09-.23.14-.47.14-.73v-2z" />
    </svg>
  );
}

function Row({
  row,
  tool,
  signedIn,
  pending,
  onToggle,
  onPickCategory,
}: {
  row: ApiRow;
  tool: ApiTool;
  signedIn: boolean;
  pending: boolean;
  onToggle: (tool: ApiTool) => void;
  onPickCategory: (event: MouseEvent<HTMLAnchorElement>, category: string) => void;
}) {
  return (
    <tr {...row.attrs}>
      <td className="entry-main">
        {row.url ? (
          <a className="entry-title" href={row.url} target="_blank" rel="noopener noreferrer">
            {row.title}
          </a>
        ) : (
          <span className="entry-title">{row.title}</span>
        )}
        {tool.is_indonesian_creator ? <span className="tool-origin-tag">Indonesian</span> : null}
        {row.summary && row.summary !== row.title ? <span className="entry-summary">{row.summary}</span> : null}
      </td>
      <td className="c category-cell">
        <a
          href={row.categoryHref ?? `/s/${row.category}`}
          onClick={(e) => onPickCategory(e, tool.category)}
        >
          {row.categoryLabel ?? row.category}
        </a>
      </td>
      <td className="c author-cell">{row.author}</td>
      <td className="d">{row.date}</td>
      <td className="c votes-cell">
        {signedIn ? (
          <button
            type="button"
            className="chip vote-chip"
            aria-pressed={tool.voted}
            aria-label={`${tool.voted ? 'Remove thumb from' : 'Thumb up'} ${tool.name}; ${tool.votes} ${tool.votes === 1 ? 'thumb' : 'thumbs'}`}
            title={tool.voted ? 'Undo your thumb up' : 'Thumb up this tool'}
            disabled={pending}
            onClick={() => onToggle(tool)}
          >
            <ThumbUpIcon />
            <span>{tool.votes}</span>
          </button>
        ) : (
          <span className="chip vote-chip vote-count">
            <ThumbUpIcon />
            <span aria-hidden="true">{tool.votes}</span>
            <span className="sr-only">{tool.votes === 1 ? '1 thumb' : `${tool.votes} thumbs`}</span>
          </span>
        )}
      </td>
    </tr>
  );
}

interface Props {
  tools: ApiTool[];
  meta: ApiPageMeta | null;
  initialCounts?: Record<string, number> | null;
  initialIndonesianCount?: number | null;
  buildFailed: boolean;
}

export default function ToolsList({
  tools,
  meta,
  initialCounts = null,
  initialIndonesianCount = null,
  buildFailed,
}: Props) {
  const [rows, setRows] = useState<ApiTool[]>(tools);
  const [pageMeta, setPageMeta] = useState<ApiPageMeta | null>(meta);
  const [status, setStatus] = useState<LoadStatus>(buildFailed ? 'degraded' : 'ready');
  const [busy, setBusy] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [counts, setCounts] = useState<Record<string, number> | null>(initialCounts);
  const [indonesianCount, setIndonesianCount] = useState<number | null>(initialIndonesianCount);
  const [input, setInput] = useState('');
  const [query, setQuery] = useState<ToolParams>(DEFAULT_TOOL_PARAMS);
  const [attempt, setAttempt] = useState(0);
  const [hydrated, setHydrated] = useState(false);
  const [signedIn, setSignedIn] = useState(false);
  const [pendingVote, setPendingVote] = useState<string | null>(null);
  const [voteError, setVoteError] = useState('');
  const panelRef = useRef<HTMLFormElement>(null);
  const countRef = useRef<HTMLParagraphElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const typeChipsRef = useRef<HTMLDivElement>(null);
  const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const params = readToolParams(location.search);
    setInput(params.q);
    setQuery(params);
    history.replaceState(null, '', toolHrefFor(params));
    setSignedIn(!!storedPair()?.access_token);
    setHydrated(true);
  }, []);

  useEffect(() => {
    const onPop = () => {
      if (debounceRef.current !== null) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
      const params = readToolParams(location.search);
      setInput(params.q);
      setQuery(params);
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    const controller = new AbortController();
    setBusy(true);
    setAttempted(true);
    fetchTools(toolApiQuery(query), undefined, controller.signal, storedPair()?.access_token)
      .then((result) => {
        if (controller.signal.aborted) return;
        setRows(result.data);
        setPageMeta(result.meta);
        setStatus('ready');
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
        setRows(tools);
        setPageMeta(meta);
        setStatus('degraded');
      })
      .finally(() => {
        if (!controller.signal.aborted) setBusy(false);
      });
    return () => controller.abort();
  }, [query, hydrated, attempt, tools, meta]);

  useEffect(() => {
    revealPressedChip(typeChipsRef.current);
  }, [query.group, counts]);

  useEffect(() => {
    if (!hydrated || input.trim() === query.q) return;
    if (debounceRef.current !== null) clearTimeout(debounceRef.current);
    debounceRef.current = setTimeout(() => {
      debounceRef.current = null;
      const next: ToolParams = { ...query, q: input.trim(), page: 1 };
      if (sameToolParams(next, query)) return;
      history.replaceState(null, '', toolHrefFor(next));
      setQuery(next);
    }, SEARCH_DEBOUNCE_MS);
    return () => {
      if (debounceRef.current !== null) {
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
      }
    };
  }, [input, query, hydrated]);

  useEffect(() => {
    if (!hydrated) return;
    const controller = new AbortController();
    fetchToolFacetCounts({ q: query.q, group: query.group, indonesian: query.indonesian }, controller.signal)
      .then((next) => {
        if (controller.signal.aborted) return;
        setCounts(next.groups);
        setIndonesianCount(next.indonesian);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        // A stale count would describe other filters, so show none.
        setCounts(null);
        setIndonesianCount(null);
      });
    return () => controller.abort();
  }, [query.q, query.group, query.indonesian, hydrated, attempt]);

  function commit(next: ToolParams, mode: 'push' | 'replace', withPage = false): void {
    if (debounceRef.current !== null) {
      clearTimeout(debounceRef.current);
      debounceRef.current = null;
    }
    if (sameToolParams(next, query)) return;
    const href = toolHrefFor(next, withPage);
    if (mode === 'push') history.pushState(null, '', href);
    else history.replaceState(null, '', href);
    setQuery(next);
  }

  function handleSearchSubmit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    commit({ ...query, q: input.trim(), page: 1 }, 'replace');
  }

  function clearSearch(): void {
    searchRef.current?.focus();
    setInput('');
    commit({ ...query, q: '', page: 1 }, 'push');
  }

  function pickGroup(value: ToolGroupValue): void {
    commit({ ...query, q: input.trim(), group: value, page: 1 }, 'push');
  }

  function pickIndonesian(): void {
    commit({ ...query, q: input.trim(), indonesian: !query.indonesian, page: 1 }, 'push');
  }

  function pickSort(raw: string): void {
    const sort: ToolSortValue = normalizeToolSort(raw);
    commit({ ...query, q: input.trim(), sort, page: 1 }, 'push');
  }

  function pickQuickQuery(value: string): void {
    const nextQ = needle.toLowerCase() === value.toLowerCase() ? '' : value;
    setInput(nextQ);
    commit({ ...query, q: nextQ, page: 1 }, 'push');
  }

  // The pressed control unmounts, which would drop keyboard focus to the top of the page.
  function focusCount(): void {
    countRef.current?.focus({ preventScroll: true });
  }

  function removeFilter(key: ActiveToolFilter['key']): void {
    focusCount();
    if (key === 'group') {
      commit({ ...query, q: input.trim(), group: '', page: 1 }, 'push');
    } else if (key === 'indonesian') {
      commit({ ...query, q: input.trim(), indonesian: false, page: 1 }, 'push');
    } else if (key === 'q') {
      setInput('');
      commit({ ...query, q: '', page: 1 }, 'push');
    } else {
      commit({ ...query, q: input.trim(), sort: DEFAULT_TOOL_PARAMS.sort, page: 1 }, 'push');
    }
  }

  function jumpTo(page: number): void {
    focusCount();
    commit({ ...query, q: input.trim(), page }, 'push', true);
  }

  function goPage(event: MouseEvent<HTMLAnchorElement>, page: number): void {
    if (!isPlainLeftClick(event)) return;
    event.preventDefault();
    jumpTo(page);
    panelRef.current?.scrollIntoView({ block: 'start' });
  }

  function goCategory(event: MouseEvent<HTMLAnchorElement>, category: string): void {
    if (!isPlainLeftClick(event)) return;
    const group = normalizeToolGroup(category);
    if (!group) return;
    event.preventDefault();
    pickGroup(group);
  }

  function clearFilters(): void {
    focusCount();
    setInput('');
    commit(DEFAULT_TOOL_PARAMS, 'push');
  }

  async function toggleVote(tool: ApiTool): Promise<void> {
    if (pendingVote !== null) return;
    setVoteError('');
    const hadTokens = !!storedPair();
    setPendingVote(tool.id);
    try {
      const pair = await ensurePair();
      if (!pair?.access_token) {
        if (hadTokens) handleExpiredSession();
        else setSignedIn(false);
        return;
      }
      const result = tool.voted
        ? await unvoteTool(tool.id, pair.access_token)
        : await voteTool(tool.id, pair.access_token);
      setRows((current) =>
        current.map((row) => (row.id === tool.id ? { ...row, votes: result.votes, voted: result.voted } : row)),
      );
    } catch (error) {
      if (isTokenExpired(error)) {
        handleExpiredSession();
        return;
      }
      setVoteError(
        error instanceof ApiError ? error.message : 'Could not reach the API - your thumb was not saved.',
      );
    } finally {
      setPendingVote(null);
    }
  }

  const mappedRows = useMemo(
    () => rows.map((tool) => ({ tool, row: toolToRow(tool, TOOL_CATEGORY_NAME[tool.category]) })),
    [rows],
  );
  const viewMeta = pageMeta ?? {
    page: 1,
    per_page: TOOL_PAGE_SIZE,
    total: rows.length,
    total_pages: rows.length ? 1 : 0,
  };
  const activeGroup = toolGroupMeta(query.group);
  const needle = query.q.trim();
  const activeFilters = activeToolFilters(query);
  const hasFilter = Boolean(needle || query.group || query.indonesian);
  const loginHref = `/login?next=${encodeURIComponent(hydrated ? toolHrefFor(query) : TOOL_PATH)}`;

  return (
    <>
      <form ref={panelRef} className="filter-panel" role="search" onSubmit={handleSearchSubmit}>
        <div className="filter-top">
          <div className="filter-search">
            <label className="sr-only" htmlFor="tool-q">
              Search AI tools
            </label>
            <svg className="filter-search-icon" aria-hidden="true" viewBox="0 0 20 20" fill="none">
              <circle cx="8.7" cy="8.7" r="5.8" stroke="currentColor" strokeWidth="1.7" />
              <path d="m13 13 4 4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" />
            </svg>
            <input
              ref={searchRef}
              id="tool-q"
              type="search"
              value={input}
              placeholder={activeGroup.searchPlaceholder}
              onChange={(e) => setInput(e.currentTarget.value)}
            />
            {input ? (
              <button
                type="button"
                className="filter-search-clear"
                aria-label="Clear search"
                onClick={clearSearch}
              >
                ×
              </button>
            ) : null}
          </div>
          <div className="filter-select">
            <label className="control-label" htmlFor="tool-sort">
              Sort
            </label>
            <select id="tool-sort" value={query.sort} onChange={(e) => pickSort(e.currentTarget.value)}>
              {TOOL_SORT_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="filter-facets">
          <div className="facet facet-wide">
            <span className="control-label">Type</span>
            <div ref={typeChipsRef} className="chips" role="group" aria-label="Filter tools by type">
              {TOOL_GROUPS.map((g) => (
                <button
                  key={g.value || 'all'}
                  type="button"
                  className="chip"
                  aria-pressed={query.group === g.value}
                  disabled={counts !== null && query.group !== g.value && g.value !== '' && !counts[g.value]}
                  onClick={() => pickGroup(g.value !== '' && query.group === g.value ? '' : g.value)}
                >
                  {g.label}
                  {counts !== null ? <span className="chip-count">{counts[g.value] ?? 0}</span> : null}
                </button>
              ))}
            </div>
          </div>

          <div className="facet">
            <span className="control-label">Origin</span>
            <div className="chips" role="group" aria-label="Filter tools by creator origin">
              <button
                type="button"
                className="chip"
                aria-pressed={query.indonesian}
                disabled={indonesianCount === 0 && !query.indonesian}
                onClick={pickIndonesian}
              >
                Indonesian creators
                {indonesianCount !== null ? <span className="chip-count">{indonesianCount}</span> : null}
              </button>
            </div>
          </div>
        </div>

        {activeGroup.quickQueries.length > 0 ? (
          <div className="facet facet-wide facet-quick">
            <span className="control-label">Quick filter</span>
            <div className="chips" role="group" aria-label="Quick search filters">
              {activeGroup.quickQueries.map((item) => (
                <button
                  key={item.q}
                  type="button"
                  className="chip quick-chip"
                  aria-pressed={needle.toLowerCase() === item.q.toLowerCase()}
                  onClick={() => pickQuickQuery(item.q)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
        ) : null}
      </form>

      <div className="list-meta">
        <p ref={countRef} className="list-count" id="count" aria-live="polite" tabIndex={-1}>
          {toolResultRange(viewMeta.page, viewMeta.per_page, rows.length, viewMeta.total)}
        </p>
        {activeFilters.map((item) => (
          <button
            key={item.key}
            type="button"
            className="filter-pill"
            aria-label={`Remove ${item.label}`}
            onClick={() => removeFilter(item.key)}
          >
            <span>{item.label}</span>
            <span aria-hidden="true">×</span>
          </button>
        ))}
        {activeFilters.length > 0 ? (
          <button type="button" className="linkbutton filter-clear" onClick={clearFilters}>
            Clear all
          </button>
        ) : null}
        {!signedIn ? (
          <p className="small list-note">
            To thumb up, <a href={loginHref}>log in</a> first.
          </p>
        ) : null}
      </div>

      {activeGroup.hint ? <p className="small list-hint">{activeGroup.hint}</p> : null}

      {voteError ? (
        <p className="small err" role="alert">
          {voteError}
        </p>
      ) : null}

      {status === 'degraded' ? (
        <div className="notice" role="status">
          <p>
            {attempted
              ? `The live tools list is unavailable${
                  rows.length > 0 ? ` - showing the first ${rows.length} rows from the last build` : ''
                }. Search, filters, and paging need the live tools list.`
              : 'The tools list is unavailable at build time. Loading live tools...'}
          </p>
          <button
            type="button"
            className="category-toggle"
            onClick={() => setAttempt((n) => n + 1)}
            disabled={busy}
          >
            Try again
          </button>
        </div>
      ) : null}

      {rows.length > 0 ? (
        <table className="rows" aria-busy={busy}>
          <thead>
            <tr>
              <th scope="col">Tool</th>
              <th scope="col" className="col-category">Type</th>
              <th scope="col" className="col-author">Status</th>
              <th scope="col" className="col-date">Updated</th>
              <th scope="col" className="col-votes">Thumbs</th>
            </tr>
          </thead>
          <tbody>
            {mappedRows.map(({ tool, row }) => (
              <Row
                key={tool.id}
                row={row}
                tool={tool}
                signedIn={signedIn}
                pending={pendingVote === tool.id}
                onToggle={toggleVote}
                onPickCategory={goCategory}
              />
            ))}
          </tbody>
        </table>
      ) : busy ? (
        <p className="small muted">Loading tools...</p>
      ) : status === 'degraded' ? null : (
        <div className="empty-state">
          {viewMeta.total === 0 ? (
            <p>{hasFilter ? 'No tools match those filters.' : 'No tools yet. Check back soon.'}</p>
          ) : (
            <p>No rows on this page.</p>
          )}
          {viewMeta.total > 0 ? (
            <button type="button" className="category-toggle" onClick={() => jumpTo(1)}>
              Back to page 1
            </button>
          ) : hasFilter ? (
            <button type="button" className="category-toggle" onClick={clearFilters}>
              Clear filters
            </button>
          ) : null}
        </div>
      )}

      {status === 'ready' && viewMeta.total_pages > 1 ? (
        <nav className="pager" aria-label="Tool pages">
          {query.page > 1 ? (
            <a
              href={toolHrefFor({ ...query, page: query.page - 1 }, true)}
              onClick={(e) => goPage(e, query.page - 1)}
            >
              Prev
            </a>
          ) : (
            <span className="disabled" aria-disabled="true">
              Prev
            </span>
          )}
          {toolPageItems(query.page, viewMeta.total_pages).map((item, index) =>
            item === '...' ? (
              <span key={`gap-${index}`} className="gap">
                ...
              </span>
            ) : (
              <a
                key={item}
                href={toolHrefFor({ ...query, page: item }, true)}
                aria-current={item === query.page ? 'page' : undefined}
                onClick={(e) => goPage(e, item)}
              >
                {item}
              </a>
            ),
          )}
          {query.page < viewMeta.total_pages ? (
            <a
              href={toolHrefFor({ ...query, page: query.page + 1 }, true)}
              onClick={(e) => goPage(e, query.page + 1)}
            >
              Next
            </a>
          ) : (
            <span className="disabled" aria-disabled="true">
              Next
            </span>
          )}
        </nav>
      ) : null}
    </>
  );
}
