/** Query state, filter definitions, facet counts, and paging math for `/tools`.
 *  Zero DOM or React access so Astro SSR and the client island share one core. */

import { TOOL_GROUP_VALUE, fetchToolCategories, fetchTools } from './api';
import type { ToolQuery } from './api';

export const TOOL_PAGE_SIZE = 50;
export const TOOL_PATH = '/tools/';

export type ToolGroupValue = '' | 'provider' | 'coding-agent' | 'ade' | 'personal-agent';

export interface QuickQuery {
  readonly label: string;
  readonly q: string;
}

export interface ToolGroup {
  readonly value: ToolGroupValue;
  readonly label: string;
  readonly hint: string;
  readonly searchPlaceholder: string;
  readonly quickQueries: readonly QuickQuery[];
}

const ALL_TOOLS_GROUP: ToolGroup = {
  value: '',
  label: 'All',
  hint: '',
  searchPlaceholder: 'Search tools by name, website, or feature',
  quickQueries: [],
};

export const TOOL_GROUPS: readonly ToolGroup[] = [
  ALL_TOOLS_GROUP,
  {
    value: 'provider',
    label: 'Providers',
    hint: 'Providers: labs and routers offering foundation models via API or open weights.',
    searchPlaceholder: 'Search providers by name, website, or min spend',
    quickQueries: [
      { label: '$0', q: '$0' },
      { label: 'pay-as-you-go', q: 'pay-as-you-go' },
      { label: 'free', q: 'free' },
      { label: 'Rp', q: 'Rp' },
    ],
  },
  {
    value: 'coding-agent',
    label: 'Coding Agents',
    hint: 'Coding agents: hand one a task; it plans, edits, tests, and returns a reviewable change.',
    searchPlaceholder: 'Search coding agents by name or website',
    quickQueries: [],
  },
  {
    value: 'ade',
    label: 'Dev Environments',
    hint: 'AI dev environments (ADE): agent-first workspaces that own the editor, runtime, and deploy surface.',
    searchPlaceholder: 'Search dev environments by name, website, or feature',
    quickQueries: [
      { label: 'worktree', q: 'worktree' },
      { label: 'open-source', q: 'open-source' },
      { label: 'multi-agent', q: 'multi-agent' },
      { label: 'local-first', q: 'local-first' },
      { label: 'diff review', q: 'diff review' },
    ],
  },
  {
    value: 'personal-agent',
    label: 'Personal AI Agents',
    hint: 'Personal AI Agents: assistants for individual tasks and workflows.',
    searchPlaceholder: 'Search personal AI agents by name or website',
    quickQueries: [],
  },
];

export type ToolSortValue = 'votes|desc' | 'catalog' | 'updated|desc' | 'name|asc' | 'name|desc';

export interface ToolSortOption {
  readonly value: ToolSortValue;
  readonly label: string;
}

export const DEFAULT_TOOL_SORT: ToolSortValue = 'votes|desc';

export const TOOL_SORT_OPTIONS: readonly ToolSortOption[] = [
  { value: 'votes|desc', label: 'Most thumbs' },
  { value: 'catalog', label: 'Catalog order' },
  { value: 'updated|desc', label: 'Newest updated' },
  { value: 'name|asc', label: 'Name (A-Z)' },
  { value: 'name|desc', label: 'Name (Z-A)' },
];

export interface ToolParams {
  q: string;
  group: ToolGroupValue;
  indonesian: boolean;
  sort: ToolSortValue;
  page: number;
}

export const DEFAULT_TOOL_PARAMS: ToolParams = {
  q: '',
  group: '',
  indonesian: false,
  sort: DEFAULT_TOOL_SORT,
  page: 1,
};

export interface ActiveToolFilter {
  key: 'group' | 'indonesian' | 'q' | 'sort';
  label: string;
}

export function sameToolParams(a: ToolParams, b: ToolParams): boolean {
  return (
    a.q === b.q &&
    a.group === b.group &&
    a.indonesian === b.indonesian &&
    a.sort === b.sort &&
    a.page === b.page
  );
}

export function normalizeToolGroup(raw: string): ToolGroupValue {
  const cleaned = raw.trim().toLowerCase();
  const mapped = TOOL_GROUP_VALUE[cleaned] ?? cleaned;
  return TOOL_GROUPS.find((g) => g.value === mapped)?.value ?? '';
}

export function normalizeToolSort(raw: string): ToolSortValue {
  return TOOL_SORT_OPTIONS.find((o) => o.value === raw)?.value ?? DEFAULT_TOOL_SORT;
}

export function toolGroupMeta(group: ToolGroupValue): ToolGroup {
  return TOOL_GROUPS.find((g) => g.value === group) ?? ALL_TOOLS_GROUP;
}

export function readToolParams(search: string): ToolParams {
  const params = new URLSearchParams(search);
  const rawGroup = params.get('group') ?? params.get('category') ?? '';
  const rawSort = (params.get('sort') ?? '').trim().toLowerCase();
  const rawOrder = (params.get('order') ?? '').trim().toLowerCase();
  let sort: ToolSortValue = DEFAULT_TOOL_SORT;
  if (rawSort === 'catalog') {
    sort = 'catalog';
  } else if (rawSort) {
    const dir = rawOrder || (rawSort === 'votes' || rawSort === 'updated' ? 'desc' : rawSort === 'name' ? 'asc' : '');
    sort = normalizeToolSort(`${rawSort}|${dir}`);
  }
  const rawIndonesian = (params.get('indonesian') ?? '').trim().toLowerCase();
  const rawPage = (params.get('page') ?? '').trim();
  const parsedPage = /^\d+$/.test(rawPage) ? Number.parseInt(rawPage, 10) : Number.NaN;
  return {
    q: (params.get('q') ?? '').trim(),
    group: normalizeToolGroup(rawGroup),
    indonesian: rawIndonesian === 'true' || rawIndonesian === '1' || rawIndonesian === 't',
    sort,
    page: Number.isSafeInteger(parsedPage) && parsedPage >= 1 ? parsedPage : 1,
  };
}

export function toolHrefFor(next: ToolParams, withPage = false): string {
  const params = new URLSearchParams();
  const q = next.q.trim();
  if (q) params.set('q', q);
  if (next.group) params.set('group', next.group);
  if (next.indonesian) params.set('indonesian', 'true');
  if (next.sort === 'catalog') {
    params.set('sort', 'catalog');
  } else if (next.sort !== DEFAULT_TOOL_SORT) {
    const [key = '', dir = ''] = next.sort.split('|');
    if (key && dir) {
      params.set('sort', key);
      params.set('order', dir);
    }
  }
  if (withPage || next.page > 1) params.set('page', String(next.page));
  const search = params.toString();
  return `${TOOL_PATH}${search ? `?${search}` : ''}`;
}

export function toolApiQuery(next: ToolParams): ToolQuery {
  const sort = next.sort === 'catalog' ? '' : next.sort;
  const [key = '', dir = ''] = sort.split('|');
  return {
    q: next.q.trim() || undefined,
    group: next.group || undefined,
    indonesian: next.indonesian || undefined,
    sort: key || undefined,
    order: key ? dir || undefined : undefined,
    page: next.page,
    perPage: TOOL_PAGE_SIZE,
  };
}

export function activeToolFilters(params: ToolParams): ActiveToolFilter[] {
  const filters: ActiveToolFilter[] = [];
  if (params.group) {
    const group = TOOL_GROUPS.find((g) => g.value === params.group);
    if (group) filters.push({ key: 'group', label: `Type: ${group.label}` });
  }
  if (params.indonesian) {
    filters.push({ key: 'indonesian', label: 'Indonesian creators' });
  }
  const q = params.q.trim();
  if (q) {
    filters.push({ key: 'q', label: `Search: "${q}"` });
  }
  if (params.sort !== DEFAULT_TOOL_SORT) {
    const sort = TOOL_SORT_OPTIONS.find((o) => o.value === params.sort);
    if (sort) filters.push({ key: 'sort', label: `Sort: ${sort.label}` });
  }
  return filters;
}

export function toolPageItems(current: number, total: number): (number | '...')[] {
  if (total <= 0) return [];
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

export function toolGroupCounts(cats: readonly { slug: string; count: number }[]): Record<string, number> {
  const by: Record<string, number> = {};
  let all = 0;
  for (const cat of cats) {
    const group = TOOL_GROUP_VALUE[cat.slug] ?? cat.slug;
    by[group] = (by[group] ?? 0) + cat.count;
    all += cat.count;
  }
  by[''] = all;
  return by;
}

export interface ToolFacetCounts {
  groups: Record<string, number>;
  indonesian: number;
}

/** Each facet count answers "how many rows if I pick this, with the other
 *  filters kept". `/tools/categories` only knows catalog totals, so a narrowed
 *  view reads `meta.total` from one-row list requests instead. */
export async function fetchToolFacetCounts(
  params: Pick<ToolParams, 'q' | 'group' | 'indonesian'>,
  signal?: AbortSignal,
): Promise<ToolFacetCounts> {
  const q = params.q.trim() || undefined;
  const total = async (group: ToolGroupValue, indonesian: boolean): Promise<number> =>
    (await fetchTools({ q, group: group || undefined, indonesian: indonesian || undefined, perPage: 1 }, undefined, signal))
      .meta.total;
  const groupCounts = async (): Promise<Record<string, number>> => {
    if (!q && !params.indonesian) return toolGroupCounts(await fetchToolCategories());
    const totals = await Promise.all(
      TOOL_GROUPS.map(async (g) => [g.value, await total(g.value, params.indonesian)] as const),
    );
    return Object.fromEntries(totals);
  };
  const [groups, indonesian] = await Promise.all([groupCounts(), total(params.group, true)]);
  return { groups, indonesian };
}

export function toolResultRange(page: number, perPage: number, rowCount: number, total: number): string {
  const noun = total === 1 ? 'tool' : 'tools';
  if (total === 0 || rowCount === 0) return `${rowCount} of ${total} ${noun}`;
  const safePage = Math.max(1, page);
  const safePerPage = Math.max(1, perPage);
  const start = (safePage - 1) * safePerPage + 1;
  const end = start + rowCount - 1;
  return start === end
    ? `Showing ${start} of ${total} ${noun}`
    : `Showing ${start}-${end} of ${total} ${noun}`;
}
