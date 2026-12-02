import { type ArticleCategory, SITE } from '../config/site';
import { type ArticleEntry, getPublishedArticles, getReadingTime } from './content';
import { fetchLiveSubstackArticles, type LiveSubstackArticle } from './liveFeed';

export interface UnifiedArticle {
  id: string;
  title: string;
  description: string;
  pubDate: Date;
  updatedDate?: Date;
  category: ArticleCategory;
  tags: string[];
  featured: boolean;
  pinned: boolean;
  source: 'local' | 'substack';
  externalUrl?: string;
  heroImage?: string;
  heroAlt?: string;
  readingTime: string;
  entry?: ArticleEntry;
  htmlContent?: string;
  headings?: Array<{ depth: 2 | 3; slug: string; text: string }>;
}

export interface UnifiedMonthGroup {
  monthIndex: number;
  monthName: string;
  articles: UnifiedArticle[];
}

export interface UnifiedYearGroup {
  year: number;
  count: number;
  months: UnifiedMonthGroup[];
}

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

function normalizeExternalKey(raw?: string): string {
  if (!raw) return '';
  try {
    const u = new URL(raw);
    u.search = '';
    u.hash = '';
    return `${u.origin}${u.pathname.replace(/\/+$/, '')}`.toLowerCase();
  } catch {
    return raw.replace(/\/+$/, '').toLowerCase();
  }
}

function fromLocalEntry(entry: ArticleEntry): UnifiedArticle {
  const source: 'local' | 'substack' =
    entry.data.source === 'substack' || Boolean(entry.data.externalUrl?.includes('substack.com'))
      ? 'substack'
      : 'local';

  return {
    id: entry.id,
    title: entry.data.title,
    description: entry.data.description,
    pubDate: entry.data.pubDate,
    updatedDate: entry.data.updatedDate,
    category: entry.data.category,
    tags: entry.data.tags,
    featured: entry.data.featured,
    pinned: Boolean(entry.data.pinned),
    source,
    externalUrl: entry.data.externalUrl,
    heroImage: entry.data.heroImage,
    heroAlt: entry.data.heroAlt,
    readingTime: getReadingTime(entry.body),
    entry,
  };
}

export function toUnifiedArticle(input: UnifiedArticle | ArticleEntry): UnifiedArticle {
  return 'data' in input ? fromLocalEntry(input) : input;
}

function fromLiveSubstack(live: LiveSubstackArticle): UnifiedArticle {
  return {
    id: live.slug,
    title: live.title,
    description: live.description,
    pubDate: live.pubDate,
    category: live.category,
    tags: live.tags,
    featured: false,
    pinned: false,
    source: 'substack',
    externalUrl: live.externalUrl,
    heroImage: live.heroImage,
    readingTime: getReadingTime(live.plainText),
    htmlContent: live.htmlContent,
    headings: live.headings,
  };
}

export async function getMergedArticles(): Promise<UnifiedArticle[]> {
  const [localEntries, liveArticles] = await Promise.all([
    getPublishedArticles(),
    fetchLiveSubstackArticles(),
  ]);

  const liveByUrl = new Map<string, LiveSubstackArticle>();
  const liveBySlug = new Map<string, LiveSubstackArticle>();
  for (const live of liveArticles) {
    liveByUrl.set(normalizeExternalKey(live.externalUrl), live);
    liveBySlug.set(live.slug.toLowerCase(), live);
  }

  const seenLiveUrls = new Set<string>();
  const seenIds = new Set<string>();
  const merged: UnifiedArticle[] = [];

  for (const entry of localEntries) {
    const unified = fromLocalEntry(entry);
    const extKey = normalizeExternalKey(unified.externalUrl);
    const liveMatch =
      (extKey && liveByUrl.get(extKey)) || liveBySlug.get(unified.id.toLowerCase());

    if (liveMatch) {
      seenLiveUrls.add(normalizeExternalKey(liveMatch.externalUrl));
      // If local synced markdown only stored a short excerpt/pointer, enrich reading time & HTML from live Substack feed.
      const localBodyLen = (entry.body || '').trim().length;
      if (localBodyLen < 800 && liveMatch.htmlContent) {
        unified.htmlContent = liveMatch.htmlContent;
        unified.headings = liveMatch.headings;
        unified.readingTime = getReadingTime(liveMatch.plainText);
      }
      if (!unified.heroImage && liveMatch.heroImage) {
        unified.heroImage = liveMatch.heroImage;
      }
    }

    seenIds.add(unified.id.toLowerCase());
    merged.push(unified);
  }

  for (const live of liveArticles) {
    const extKey = normalizeExternalKey(live.externalUrl);
    if (seenLiveUrls.has(extKey) || seenIds.has(live.slug.toLowerCase())) {
      continue;
    }
    merged.push(fromLiveSubstack(live));
  }

  const pinnedSlugs = new Set((SITE.curation.featuredArticleSlugs || []).map((s) => s.toLowerCase()));
  for (const item of merged) {
    if (pinnedSlugs.has(item.id.toLowerCase())) {
      item.pinned = true;
      item.featured = true;
    }
  }

  return merged.sort((a, b) => b.pubDate.valueOf() - a.pubDate.valueOf());
}

export function getCuratedFeaturedArticles(
  articles: readonly UnifiedArticle[],
  limit = 3,
): UnifiedArticle[] {
  const orderedSlugs = (SITE.curation.featuredArticleSlugs || []).map((s) => s.toLowerCase());
  const byId = new Map(articles.map((a) => [a.id.toLowerCase(), a]));
  const picked: UnifiedArticle[] = [];
  const pickedIds = new Set<string>();

  for (const slug of orderedSlugs) {
    const match = byId.get(slug);
    if (match && !pickedIds.has(match.id)) {
      picked.push(match);
      pickedIds.add(match.id);
    }
    if (picked.length >= limit) return picked;
  }

  for (const article of articles) {
    if ((article.pinned || article.featured) && !pickedIds.has(article.id)) {
      picked.push(article);
      pickedIds.add(article.id);
    }
    if (picked.length >= limit) return picked;
  }

  for (const article of articles) {
    if (!pickedIds.has(article.id)) {
      picked.push(article);
      pickedIds.add(article.id);
    }
    if (picked.length >= limit) break;
  }

  return picked;
}

export async function findArticleBySlug(slug: string): Promise<{
  article: UnifiedArticle | null;
  prevArticle: UnifiedArticle | null;
  nextArticle: UnifiedArticle | null;
}> {
  const articles = await getMergedArticles();
  const normalizedSlug = slug.replace(/^\/+|\/+$/g, '').toLowerCase();
  const index = articles.findIndex((a) => a.id.toLowerCase() === normalizedSlug);

  if (index === -1) {
    return { article: null, prevArticle: null, nextArticle: null };
  }

  return {
    article: articles[index],
    nextArticle: index > 0 ? articles[index - 1] : null,
    prevArticle: index < articles.length - 1 ? articles[index + 1] : null,
  };
}

export function groupUnifiedArticlesByYearMonth(
  articles: readonly UnifiedArticle[],
): UnifiedYearGroup[] {
  const yearMap = new Map<number, Map<number, UnifiedArticle[]>>();

  for (const article of articles) {
    const year = article.pubDate.getUTCFullYear();
    const month = article.pubDate.getUTCMonth();

    if (!yearMap.has(year)) yearMap.set(year, new Map());
    const monthMap = yearMap.get(year)!;
    if (!monthMap.has(month)) monthMap.set(month, []);
    monthMap.get(month)!.push(article);
  }

  return Array.from(yearMap.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([year, monthMap]) => {
      const months = Array.from(monthMap.entries())
        .sort((a, b) => b[0] - a[0])
        .map(([monthIndex, list]) => ({
          monthIndex,
          monthName: MONTHS[monthIndex] ?? 'Unknown',
          articles: list,
        }));

      const count = months.reduce((sum, m) => sum + m.articles.length, 0);
      return { year, count, months };
    });
}
