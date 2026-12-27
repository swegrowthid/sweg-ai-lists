/** Single source of truth for brand text, navigation, and category slugs.
 *  Every page reads its heading text from here, so a rename is a one-line change. */

export const SITE = {
  name: 'ai.swegrowth.id',
  room: 'community',
  title: 'ai.swegrowth.id: community AI skills',
  description:
    'A community collection of AI skills: practical workflows and notes shared openly.',
};

/** Canonical public origin — build-time override PUBLIC_CANONICAL_ORIGIN,
 *  default the production host. Trailing slashes stripped so origin + path
 *  concatenation stays exact. Read by the sign-in origin gate and the
 *  foreign-origin resume redirect. */
export const CANONICAL_ORIGIN = (
  (import.meta.env.PUBLIC_CANONICAL_ORIGIN as string | undefined) ?? 'https://ai.swegrowth.id'
).replace(/\/+$/, '');

/** Category slugs double as the `/s/<slug>` route segment. The name is what renders. */
export const CATEGORIES = [
  { slug: 'coding', name: 'coding & dev tools' },
  { slug: 'writing', name: 'writing & editing' },
  { slug: 'research', name: 'research & analysis' },
  { slug: 'prompts', name: 'system prompts' },
  { slug: 'agents', name: 'agent configs' },
  { slug: 'mcp', name: 'mcp & tools' },
  { slug: 'models', name: 'model presets' },
  { slug: 'ops', name: 'team & ops' },
] as const;

export type CategorySlug = (typeof CATEGORIES)[number]['slug'];

/** Static slug -> display name lookup. Call sites do `CATEGORY_NAME[slug] ?? slug`
 *  so a typo in an entry's `category` stays visible instead of rendering blank. */
export const CATEGORY_NAME: Record<string, string> = Object.fromEntries(
  CATEGORIES.map((c) => [c.slug, c.name]),
);

/** Primary navigation, grouped with dividers in the header.
 *  The benchmark is the partner site CAPY.BENCH (eval.rizafahmi.com); the
 *  shared cross-link agreement puts it beside AI Tools, and Base.astro's
 *  external-link script opens it in a new tab. */
export const NAV = [
  [
    { href: '/skill', label: 'AI Skills' },
    { href: '/tools', label: 'AI Tools' },
    { href: 'https://eval.rizafahmi.com/', label: 'AI Benchmark' },
    { href: '/wanted', label: 'Wanted List', badge: true },
  ],
  [{ href: '/news', label: 'AI News Digest' }],
  [{ href: '/help', label: 'What is This Web?' }],
];

/** Auth-gated account action shown beside the account menu. */
export const ACCOUNT_ACTION = { href: '/submit', label: 'Post a Skill' };
