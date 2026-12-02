import { metric } from '@vercel/functions';
import { type ArticleCategory, SITE } from '../config/site';
import type { CreatorEntry } from './content';

export type DispatchPlatform =
  | 'substack'
  | 'thread'
  | 'playlist'
  | 'youtube'
  | 'podcast'
  | 'talk';

export interface DispatchItem {
  id: string;
  title: string;
  description: string;
  pubDate: Date;
  platform: DispatchPlatform;
  url: string;
  durationOrFormat?: string;
  source: 'live' | 'archive';
}

interface SubstackFeedItem {
  entity_key?: string;
  type?: string;
  context?: {
    type?: string;
    timestamp?: string;
  };
  comment?: {
    body?: string;
    date?: string;
  };
  post?: {
    title?: string;
    subtitle?: string;
    truncated_body_text?: string;
    canonical_url?: string;
    post_date?: string;
  };
}

const DEFAULT_SUBSTACK_PROFILE_ID = SITE.feeds.substackProfileId;
const DEFAULT_SUBSTACK_HANDLE = SITE.feeds.substackHandle;
const DEFAULT_SUBSTACK_FEED_URL = SITE.feeds.substackFeedUrl;
const UPSTREAM_TIMEOUT_MS = 2500;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function readEnv(key: string): string | undefined {
  const fromVite = (import.meta.env as Record<string, string | undefined>)[key];
  return fromVite || process.env[key];
}

export interface LiveSubstackArticle {
  slug: string;
  title: string;
  description: string;
  pubDate: Date;
  externalUrl: string;
  htmlContent: string;
  plainText: string;
  headings: Array<{ depth: 2 | 3; slug: string; text: string }>;
  category: ArticleCategory;
  tags: string[];
  heroImage?: string;
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, num) => String.fromCodePoint(Number(num)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
}

export function cleanPlainText(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/<[^>]+>/g, ' ')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitNoteHeadline(text: string): { title: string; description: string } {
  const cleaned = cleanPlainText(text);
  if (!cleaned) {
    return { title: 'Note', description: '' };
  }

  // Prefer breaking cleanly on sentence or colon boundary near 35-85 chars.
  const sentenceMatch = /^(.{18,88}?)(?:[.!?](?:\s|$)|:\s+)(.+)$/.exec(cleaned);
  if (sentenceMatch) {
    return {
      title: sentenceMatch[1].trim(),
      description: sentenceMatch[2].trim(),
    };
  }

  if (cleaned.length <= 84) {
    return { title: cleaned, description: cleaned };
  }

  const sliceAt = cleaned.lastIndexOf(' ', 78);
  const title = sliceAt > 30 ? cleaned.slice(0, sliceAt).trim() : cleaned.slice(0, 78).trim();
  const rest = cleaned.slice(title.length).trim();
  return {
    title,
    description: rest || cleaned,
  };
}

function normalizeUrlKey(rawUrl: string): string {
  try {
    const u = new URL(rawUrl);
    const listId = u.searchParams.get('list');
    const videoId = u.searchParams.get('v');
    const preserved = new URLSearchParams();
    if (listId) preserved.set('list', listId);
    if (videoId) preserved.set('v', videoId);
    const query = preserved.toString();
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}${query ? `?${query}` : ''}`.toLowerCase();
  } catch {
    return rawUrl.replace(/\/+$/, '').toLowerCase();
  }
}

export function parseSubstackProfileItems(
  items: SubstackFeedItem[],
  handle = DEFAULT_SUBSTACK_HANDLE,
): DispatchItem[] {
  const parsed: DispatchItem[] = [];

  for (const item of items) {
    const contextType = item.context?.type || '';
    if (contextType.includes('restack')) continue;

    const isAuthoredNote = item.type === 'comment' && contextType === 'note';
    if (!isAuthoredNote) continue;

    const rawDate = item.context?.timestamp || item.comment?.date;
    const pubDate = rawDate ? new Date(rawDate) : new Date();
    if (Number.isNaN(pubDate.valueOf())) continue;

    if (item.entity_key && item.comment?.body) {
      const { title, description } = splitNoteHeadline(item.comment.body);
      parsed.push({
        id: `substack-${item.entity_key}`,
        title,
        description,
        pubDate,
        platform: 'substack',
        url: `https://substack.com/@${handle}/note/${item.entity_key}`,
        durationOrFormat: 'Note',
        source: 'live',
      });
    }
  }

  return parsed;
}

function extractXmlTag(block: string, tagName: string): string {
  const regex = new RegExp(`<${tagName}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tagName}>`, 'i');
  const m = regex.exec(block);
  return m ? m[1].trim() : '';
}

export function parseRssOrAtomFeed(
  xml: string,
  platform: DispatchPlatform = 'thread',
): DispatchItem[] {
  const results: DispatchItem[] = [];

  const rssItems = [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  const atomEntries =
    rssItems.length === 0
      ? [...xml.matchAll(/<entry\b[^>]*>([\s\S]*?)<\/entry>/gi)].map((m) => m[1])
      : [];
  const blocks = rssItems.length > 0 ? rssItems : atomEntries;

  for (const [idx, block] of blocks.entries()) {
    const rawTitle = extractXmlTag(block, 'title');
    const rawDesc =
      extractXmlTag(block, 'description') ||
      extractXmlTag(block, 'summary') ||
      extractXmlTag(block, 'content');
    const rawDate =
      extractXmlTag(block, 'pubDate') ||
      extractXmlTag(block, 'published') ||
      extractXmlTag(block, 'updated');

    let link = decodeHtmlEntities(extractXmlTag(block, 'link')).trim();
    if (!link) {
      const atomLinkMatch = /<link[^>]+href=["']([^"']+)["'][^>]*\/?>/i.exec(block);
      link = atomLinkMatch ? decodeHtmlEntities(atomLinkMatch[1]).trim() : '';
    }
    if (!link) continue;

    const pubDate = rawDate ? new Date(rawDate) : new Date();
    if (Number.isNaN(pubDate.valueOf())) continue;

    const cleanedTitle = cleanPlainText(rawTitle);
    const cleanedDesc = cleanPlainText(rawDesc);
    const baseText = cleanedDesc || cleanedTitle;
    if (!baseText) continue;

    // Many X RSS bridges emit boilerplate like "Name (@handle)" or "Post by @handle" in <title>.
    const firstName = SITE.name.trim().split(/\s+/)[0] || '';
    const xHandleBare = (SITE.feeds.xHandle || SITE.xHandle || '').replace(/^@/, '');
    const authorPatterns = [
      firstName ? `${escapeRegex(SITE.name)}|${escapeRegex(firstName)}` : '',
      xHandleBare ? `@?${escapeRegex(xHandleBare)}` : '',
    ].filter(Boolean);
    const authorBoilerplateRe = authorPatterns.length
      ? new RegExp(`^(?:${authorPatterns.join('|')})\\b.*(?::|on x)?$`, 'i')
      : null;

    const isGenericAuthorTitle =
      !cleanedTitle ||
      Boolean(authorBoilerplateRe?.test(cleanedTitle)) ||
      /^(?:post|tweet)\s+by\b/i.test(cleanedTitle);

    const split =
      !isGenericAuthorTitle
        ? { title: cleanedTitle, description: cleanedDesc || cleanedTitle }
        : splitNoteHeadline(baseText);

    results.push({
      id: `${platform}-rss-${idx}-${pubDate.valueOf()}`,
      title: split.title,
      description: split.description,
      pubDate,
      platform,
      url: link,
      durationOrFormat: platform === 'thread' ? 'X Post' : 'Feed',
      source: 'live',
    });
  }

  return results;
}

export async function fetchSubstackNotes(): Promise<DispatchItem[]> {
  const profileId = readEnv('SUBSTACK_PROFILE_ID') || DEFAULT_SUBSTACK_PROFILE_ID;
  const handle = readEnv('SUBSTACK_HANDLE') || DEFAULT_SUBSTACK_HANDLE;
  const endpoint = `https://substack.com/api/v1/reader/feed/profile/${encodeURIComponent(profileId)}`;

  const res = await fetch(endpoint, {
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    headers: {
      Accept: 'application/json',
      'User-Agent': 'prashantbhushan.com/1.0 (+https://prashantbhushancom.vercel.app)',
    },
  });

  if (!res.ok) {
    throw new Error(`Substack feed returned ${res.status}`);
  }

  const data = (await res.json()) as { items?: SubstackFeedItem[] };
  return parseSubstackProfileItems(data.items ?? [], handle);
}

async function fetchRssOrAtomUrl(
  rssUrl: string,
  platform: DispatchPlatform,
): Promise<DispatchItem[]> {
  const res = await fetch(rssUrl, {
    signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
    headers: {
      Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
      'User-Agent': `${SITE.handle || 'site'}/1.0`,
    },
  });

  if (!res.ok) {
    throw new Error(`${platform} RSS feed returned ${res.status}`);
  }

  const xml = await res.text();
  return parseRssOrAtomFeed(xml, platform);
}

export async function fetchXPostsFromRss(): Promise<DispatchItem[]> {
  const rssUrl = readEnv('X_RSS_URL');
  if (!rssUrl) return [];
  return fetchRssOrAtomUrl(rssUrl, 'thread');
}

export function creatorEntryToDispatch(entry: CreatorEntry): DispatchItem {
  return {
    id: entry.id,
    title: entry.data.title,
    description: entry.data.description,
    pubDate: entry.data.pubDate,
    platform: entry.data.platform,
    url: entry.data.url,
    durationOrFormat: entry.data.durationOrFormat,
    source: 'archive',
  };
}

function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'section';
}

function inferArticleCategory(text: string): ArticleCategory {
  const lower = text.toLowerCase();
  if (
    /\b(supreme court|high court|article\s*\d+|constitution|jurisprudence|litigation|statut|habeas|detention|bail|law|legal|court|ipc|bns|crpc|bnss|rti|judiciary)\b/.test(
      lower,
    )
  ) {
    return 'law';
  }
  if (
    /\b(vibe\s*cod|software|typescript|javascript|react|astro|electron|erp|github|cli|api|code|architecture|open-source|ai\s*agent)\b/.test(
      lower,
    )
  ) {
    return 'vibecoding';
  }
  return SITE.curation.substackDefaultCategory || 'essay';
}

export function sanitizeSubstackHtml(rawHtml: string): {
  html: string;
  headings: Array<{ depth: 2 | 3; slug: string; text: string }>;
  heroImage?: string;
} {
  const unwrapped = rawHtml.replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1').trim();
  const headings: Array<{ depth: 2 | 3; slug: string; text: string }> = [];

  let cleaned = unwrapped
    .replace(/<(script|style|iframe|object|embed|noscript|form)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<div\b[^>]*class=["'][^"']*subscription-widget[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(href|src)\s*=\s*(["'])\s*javascript:[\s\S]*?\2/gi, '$1="#"')
    .replace(/<img\b[^>]*(?:open\?token=|width=["']?1["']?|height=["']?1["']?)[^>]*\/?>/gi, '');

  // Assign deterministic IDs to h2/h3 headings for Table of Contents anchors.
  cleaned = cleaned.replace(/<(h[23])\b([^>]*)>([\s\S]*?)<\/\1>/gi, (_, tag, attrs, inner) => {
    const depth = tag.toLowerCase() === 'h2' ? 2 : 3;
    const text = cleanPlainText(inner);
    if (!text) return '';
    const existingId = /\bid\s*=\s*["']([^"']+)["']/i.exec(attrs)?.[1];
    const slug = existingId || slugifyHeading(text);
    headings.push({ depth, slug, text });
    const nextAttrs = existingId ? attrs : `${attrs} id="${slug}"`;
    return `<${tag}${nextAttrs}>${inner}</${tag}>`;
  });

  // Extract first content image URL if useful for OpenGraph/metadata, skipping empty icons.
  const firstImg = /<img\b[^>]*src=["']([^"']+)["']/i.exec(cleaned)?.[1];
  return { html: cleaned, headings, heroImage: firstImg };
}

export function parseSubstackArticlesRss(xml: string): LiveSubstackArticle[] {
  const rssItems = [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  const parsed: LiveSubstackArticle[] = [];

  for (const block of rssItems) {
    const rawTitle = extractXmlTag(block, 'title');
    const rawLink = extractXmlTag(block, 'link');
    const rawDate = extractXmlTag(block, 'pubDate');
    const rawDesc = extractXmlTag(block, 'description');
    const rawContent = extractXmlTag(block, 'content:encoded') || rawDesc;

    const title = cleanPlainText(rawTitle);
    const externalUrl = decodeHtmlEntities(rawLink).replace(/<[^>]+>/g, '').trim();
    if (!title || !externalUrl) continue;

    const pubDate = rawDate ? new Date(rawDate) : new Date();
    if (Number.isNaN(pubDate.valueOf())) continue;

    const slug =
      externalUrl
        .split('/p/')[1]
        ?.split(/[?#]/)[0]
        ?.replace(/[^a-z0-9-_]/gi, '')
        .toLowerCase() || `substack-${pubDate.valueOf()}`;

    const rawCategories = [...block.matchAll(/<category\b[^>]*>([\s\S]*?)<\/category>/gi)]
      .map((m) => cleanPlainText(m[1]).toLowerCase())
      .filter(Boolean);

    const { html, headings, heroImage } = sanitizeSubstackHtml(rawContent);
    const plainText = cleanPlainText(rawContent);
    const description = cleanPlainText(rawDesc) || plainText.slice(0, 180) || title;
    const category = inferArticleCategory(`${title} ${description} ${rawCategories.join(' ')}`);
    const tags = [...new Set(['substack', ...rawCategories])].slice(0, 5);

    parsed.push({
      slug,
      title,
      description,
      pubDate,
      externalUrl,
      htmlContent: html,
      plainText,
      headings,
      category,
      tags,
      heroImage,
    });
  }

  return parsed;
}

export async function fetchLiveSubstackArticles(): Promise<LiveSubstackArticle[]> {
  const feedUrl = readEnv('SUBSTACK_FEED_URL') || DEFAULT_SUBSTACK_FEED_URL;
  if (!feedUrl) return [];

  try {
    const res = await fetch(feedUrl, {
      signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      headers: {
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
        'User-Agent': `${SITE.handle || 'site'}/1.0`,
      },
    });
    if (!res.ok) return [];
    const xml = await res.text();
    return parseSubstackArticlesRss(xml);
  } catch {
    return [];
  }
}

export async function getMergedCreatorDispatches(
  localEntries: readonly CreatorEntry[],
): Promise<DispatchItem[]> {
  const startedAt = performance.now();
  const [notesRes, xRes] = await Promise.allSettled([
    fetchSubstackNotes(),
    fetchXPostsFromRss(),
  ]);

  const substackItems = notesRes.status === 'fulfilled' ? notesRes.value : [];
  const xItems = xRes.status === 'fulfilled' ? xRes.value : [];
  const hasAnyFailure =
    notesRes.status === 'rejected' ||
    (Boolean(readEnv('X_RSS_URL')) && xRes.status === 'rejected');

  metric('feed_sync.duration_ms', Math.round(performance.now() - startedAt));
  metric('feed_sync.fetch', 1, {
    outcome: hasAnyFailure ? 'partial' : 'success',
    substack_ok: String(notesRes.status === 'fulfilled'),
    x_ok: String(xRes.status === 'fulfilled'),
  });

  // Short-form social stream only: Substack Notes, X Posts & playlists.
  // Any publication essays (/p/...) belong in Articles instead.
  const deduped = new Map<string, DispatchItem>();
  for (const entry of localEntries) {
    if (entry.data.durationOrFormat === 'Article' || /\.substack\.com\/p\//i.test(entry.data.url)) {
      continue;
    }
    const item = creatorEntryToDispatch(entry);
    deduped.set(normalizeUrlKey(item.url), item);
  }
  for (const liveItem of [...substackItems, ...xItems]) {
    if (/\.substack\.com\/p\//i.test(liveItem.url)) continue;
    const key = normalizeUrlKey(liveItem.url);
    if (!deduped.has(key)) {
      deduped.set(key, liveItem);
    }
  }

  return [...deduped.values()].sort((a, b) => b.pubDate.valueOf() - a.pubDate.valueOf());
}
