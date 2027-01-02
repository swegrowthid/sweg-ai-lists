/** Pure helpers for post lists, shared by the Astro build and the browser
 *  refresh, so both paint identical rows. String building only - no DOM
 *  access here. */

import { CATEGORIES, CATEGORY_NAME } from '../data/site';
import { postToRow } from './api';
import type { ApiPost, ApiRow } from './api';

function esc(value: string): string {
  return value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);
}

export interface PostCategory {
  slug: string;
  name: string;
}

/** Newest first. `data-categories` carries every category of the post as JSON,
 *  because `data-category` from postToRow holds only the first one. */
export function postListRows(posts: ApiPost[]): ApiRow[] {
  return [...posts]
    .sort((a, b) => (Date.parse(b.created_at) || 0) - (Date.parse(a.created_at) || 0))
    .map((post) => {
      const row = postToRow(post);
      const categories: PostCategory[] = post.categories.map((c) => ({
        slug: c.slug,
        name: CATEGORY_NAME[c.slug] ?? c.name,
      }));
      return { ...row, attrs: { ...row.attrs, 'data-categories': JSON.stringify(categories) } };
    });
}

export function rowCategories(json: string | null | undefined): PostCategory[] {
  return json ? (JSON.parse(json) as PostCategory[]) : [];
}

/** Distinct categories in use: curated ones in CATEGORIES order, then the
 *  API-only ones by name, so a chip keeps its place between refreshes. */
export function categoriesInUse(categories: PostCategory[]): PostCategory[] {
  const bySlug = new Map(categories.map((c) => [c.slug, c]));
  const rank = (slug: string) => {
    const index = CATEGORIES.findIndex((c) => c.slug === slug);
    return index === -1 ? CATEGORIES.length : index;
  };
  return [...bySlug.values()].sort((a, b) => rank(a.slug) - rank(b.slug) || a.name.localeCompare(b.name));
}

export function postRowsHtml(rows: ApiRow[]): string {
  return rows
    .map((row) => {
      const attrs = Object.entries(row.attrs)
        .map(([key, value]) => ` ${key}="${esc(value)}"`)
        .join('');
      const summary =
        row.summary && row.summary !== row.title ? `<span class="entry-summary">${esc(row.summary)}</span>` : '';
      return (
        `<tr${attrs}><td class="entry-main"><a class="entry-title" href="${esc(row.url)}">${esc(row.title)}</a>${summary}</td>` +
        `<td class="c category-cell"><a href="${esc(row.categoryHref ?? `/s/${row.category}`)}">${esc(row.categoryLabel ?? row.category)}</a></td>` +
        `<td class="c author-cell">${esc(row.author)}</td>` +
        `<td class="d">${esc(row.date)}</td></tr>`
      );
    })
    .join('');
}
