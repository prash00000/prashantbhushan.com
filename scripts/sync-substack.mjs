import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PERSON_PATH = path.join(ROOT_DIR, 'src', 'config', 'person.json');
const personConfig = existsSync(PERSON_PATH) ? JSON.parse(readFileSync(PERSON_PATH, 'utf8')) : {};
const CREATOR_DIR = path.join(ROOT_DIR, 'src', 'content', 'creator');
const ARTICLES_DIR = path.join(ROOT_DIR, 'src', 'content', 'articles');
const PROFILE_DIR = path.join(ROOT_DIR, '.x-sync-profile');
const HANDLE = (
  process.env.SUBSTACK_HANDLE ||
  personConfig.feeds?.substackHandle ||
  'prashantbasthana'
).replace(/^@/, '');
const PROFILE_ID = String(
  process.env.SUBSTACK_PROFILE_ID ||
  personConfig.feeds?.substackProfileId ||
  '19899938'
);
const PROFILE_URL = `https://substack.com/@${HANDLE}`;
const FEED_API_URL = `https://substack.com/api/v1/reader/feed/profile/${encodeURIComponent(PROFILE_ID)}`;
const PUBLICATION_RSS_URL =
  process.env.SUBSTACK_FEED_URL ||
  personConfig.feeds?.substackFeedUrl ||
  'https://lisprashant.substack.com/feed';
const MAX_ITEMS = Number(process.env.SUBSTACK_SYNC_LIMIT || 12);
const FORCE_BROWSER = process.argv.includes('--browser');

const BROWSER_CANDIDATES = [
  'C:\\Program Files\\BraveSoftware\\Brave-Browser\\Application\\brave.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\imput\\Helium\\Application\\chrome.exe',
];

function findExternalBrowserExecutable() {
  for (const candidate of BROWSER_CANDIDATES) {
    if (existsSync(candidate)) return candidate;
  }
  const pwRoot = path.join(process.env.LOCALAPPDATA || '', 'ms-playwright');
  if (existsSync(pwRoot)) {
    const dirs = readdirSync(pwRoot).filter((d) => d.startsWith('chromium-')).sort().reverse();
    for (const dir of dirs) {
      const exe = path.join(pwRoot, dir, 'chrome-win64', 'chrome.exe');
      if (existsSync(exe)) return exe;
      const legacyExe = path.join(pwRoot, dir, 'chrome-win', 'chrome.exe');
      if (existsSync(legacyExe)) return legacyExe;
    }
  }
  return undefined;
}

function yamlEscape(str) {
  return `"${String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\r?\n/g, ' ').trim()}"`;
}

function cleanText(raw) {
  return String(raw || '')
    .replace(/https?:\/\/\S+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function splitHeadline(text) {
  const cleaned = cleanText(text);
  if (!cleaned) return { title: `Note on Substack (@${HANDLE})`, description: '' };

  const boundary = /^(.{18,88}?)(?:[.!?](?:\s|$)|:\s+)(.+)$/.exec(cleaned);
  if (boundary) {
    return {
      title: boundary[1].trim(),
      description: boundary[2].trim(),
    };
  }
  if (cleaned.length <= 84) {
    return { title: cleaned, description: cleaned };
  }
  const cut = cleaned.lastIndexOf(' ', 76);
  const title = cut > 28 ? cleaned.slice(0, cut).trim() : cleaned.slice(0, 76).trim();
  return { title, description: cleaned };
}

function loadExistingUrlsAndIds(dir) {
  const keys = new Set();
  if (!existsSync(dir)) return keys;
  for (const file of readdirSync(dir)) {
    if (!file.endsWith('.md')) continue;
    keys.add(file.replace(/\.md$/i, '').toLowerCase());
    const raw = readFileSync(path.join(dir, file), 'utf8');
    for (const m of raw.matchAll(/(?:externalUrl|url):\s*"?([^"\r\n]+)"?/gi)) {
      keys.add(m[1].replace(/\/+$/, '').toLowerCase());
    }
    for (const m of raw.matchAll(/substack\.com\/@[^/\s"']+\/note\/(c-\d+)/gi)) {
      keys.add(m[1].toLowerCase());
    }
  }
  return keys;
}

async function fetchFromSubstackApi() {
  const res = await fetch(FEED_API_URL, {
    signal: AbortSignal.timeout(8000),
    headers: {
      Accept: 'application/json',
      'User-Agent': 'Mozilla/5.0',
    },
  });
  if (!res.ok) throw new Error(`Substack API returned ${res.status}`);
  const data = await res.json();
  const parsed = [];

  for (const item of data.items || []) {
    const contextType = String(item.context?.type || '');
    if (contextType.includes('restack')) continue;

    // Only short-form authored Notes belong in creator/. Publication essays come from RSS -> articles/.
    const isNote = item.type === 'comment' && contextType === 'note';
    if (!isNote) continue;

    const rawDate = item.context?.timestamp || item.comment?.date;
    const pubDate = rawDate ? new Date(rawDate) : new Date();
    if (Number.isNaN(pubDate.valueOf())) continue;

    if (item.entity_key && item.comment?.body) {
      const { title, description } = splitHeadline(item.comment.body);
      parsed.push({
        id: String(item.entity_key),
        url: `https://substack.com/@${HANDLE}/note/${item.entity_key}`,
        pubDate: pubDate.toISOString().replace(/\.\d{3}Z$/, 'Z'),
        title,
        description,
        bodyText: item.comment.body.trim(),
        format: 'Note',
      });
    }
  }
  return parsed;
}

function unwrapCdata(str) {
  return String(str || '').replace(/^<!\[CDATA\[([\s\S]*?)\]\]>$/, '$1').trim();
}

function decodeXml(str) {
  return unwrapCdata(str)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function inferCategory(text) {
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
  return personConfig.curation?.substackDefaultCategory || 'essay';
}

function htmlToMarkdown(rawHtml) {
  let md = unwrapCdata(rawHtml)
    .replace(/<(script|style|iframe|object|embed|noscript|form)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<div\b[^>]*class=["'][^"']*subscription-widget[^"']*["'][^>]*>[\s\S]*?<\/div>/gi, '')
    .replace(/<img\b[^>]*(?:open\?token=|width=["']?1["']?|height=["']?1["']?)[^>]*\/?>/gi, '');

  md = md
    .replace(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi, (_, inner) => `\n\n# ${decodeXml(inner)}\n\n`)
    .replace(/<h2\b[^>]*>([\s\S]*?)<\/h2>/gi, (_, inner) => `\n\n## ${decodeXml(inner)}\n\n`)
    .replace(/<h3\b[^>]*>([\s\S]*?)<\/h3>/gi, (_, inner) => `\n\n### ${decodeXml(inner)}\n\n`)
    .replace(/<blockquote\b[^>]*>([\s\S]*?)<\/blockquote>/gi, (_, inner) => `\n\n> ${decodeXml(inner)}\n\n`)
    .replace(/<li\b[^>]*>([\s\S]*?)<\/li>/gi, (_, inner) => `\n- ${decodeXml(inner)}`)
    .replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, text) => {
      const clean = decodeXml(text);
      return clean ? `[${clean}](${href})` : href;
    })
    .replace(/<(?:strong|b)\b[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, (_, inner) => `**${decodeXml(inner)}**`)
    .replace(/<(?:em|i)\b[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, (_, inner) => `*${decodeXml(inner)}*`)
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|figure|section|ul|ol)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return md;
}

async function fetchFromPublicationRss() {
  const res = await fetch(PUBLICATION_RSS_URL, {
    signal: AbortSignal.timeout(8000),
    headers: { Accept: 'application/rss+xml, application/xml, text/xml', 'User-Agent': 'Mozilla/5.0' },
  });
  if (!res.ok) throw new Error(`Publication RSS returned ${res.status}`);
  const xml = await res.text();
  const blocks = [...xml.matchAll(/<item\b[^>]*>([\s\S]*?)<\/item>/gi)].map((m) => m[1]);
  const parsed = [];
  for (const block of blocks) {
    const getTag = (t) => (new RegExp(`<${t}[^>]*>([\\s\\S]*?)<\\/${t}>`, 'i').exec(block)?.[1] || '').trim();
    const title = decodeXml(getTag('title'));
    const url = unwrapCdata(getTag('link')).replace(/<[^>]+>/g, '').trim();
    const rawDate = decodeXml(getTag('pubDate'));
    const rawDesc = getTag('description');
    const rawContent = getTag('content:encoded') || rawDesc;
    const description = decodeXml(rawDesc) || title;
    if (!title || !url) continue;
    const pubDate = rawDate ? new Date(rawDate) : new Date();
    if (Number.isNaN(pubDate.valueOf())) continue;
    const slug =
      url.split('/p/')[1]?.split(/[?#]/)[0]?.replace(/[^a-z0-9-_]/gi, '').toLowerCase() ||
      `substack-${pubDate.valueOf()}`;
    const markdownBody = htmlToMarkdown(rawContent);
    const rawCategories = [...block.matchAll(/<category\b[^>]*>([\s\S]*?)<\/category>/gi)]
      .map((m) => decodeXml(m[1]).toLowerCase())
      .filter(Boolean);
    const category = inferCategory(`${title} ${description} ${rawCategories.join(' ')}`);
    const tags = [...new Set(['substack', ...rawCategories])].slice(0, 5);
    parsed.push({
      slug,
      url,
      pubDate: pubDate.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      title,
      description,
      category,
      tags,
      markdownBody,
    });
  }
  return parsed;
}

async function fetchFromExternalBrowser() {
  mkdirSync(PROFILE_DIR, { recursive: true });
  const executablePath = findExternalBrowserExecutable();
  console.log(`Launching external browser${executablePath ? ` (${path.basename(executablePath)})` : ''} for ${PROFILE_URL}...`);
  const context = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: false,
    executablePath,
    viewport: { width: 1280, height: 860 },
    args: ['--disable-blink-features=AutomationControlled'],
  });
  const page = await context.newPage();

  try {
    await page.goto(PROFILE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('a[href*="/note/c-"]', { timeout: 15000 }).catch(() => {});
    for (let i = 0; i < 2; i += 1) {
      await page.mouse.wheel(0, 600);
      await page.waitForTimeout(700);
    }

    const items = await page.evaluate((handle) => {
      const out = [];
      const seen = new Set();
      for (const link of document.querySelectorAll(`a[href*="/note/c-"]`)) {
        const href = link.getAttribute('href') || '';
        const idMatch = /(c-\d+)/.exec(href);
        if (!idMatch) continue;
        const id = idMatch[1];
        if (seen.has(id)) continue;
        seen.add(id);

        const card = link.closest('[role="article"], article, div[class*="feed"], div[class*="note"]') || link.parentElement;
        const text = card?.innerText?.trim() || '';
        const timeEl = card?.querySelector('time[datetime]');
        const datetime = timeEl?.getAttribute('datetime') || new Date().toISOString();
        if (!text) continue;

        out.push({
          id,
          url: `https://substack.com/@${handle}/note/${id}`,
          pubDate: datetime,
          bodyText: text,
        });
      }
      return out;
    }, HANDLE);

    return items.map((item) => {
      const { title, description } = splitHeadline(item.bodyText);
      return {
        ...item,
        title,
        description,
        format: 'Note',
      };
    });
  } finally {
    await page.close().catch(() => {});
    await context.close().catch(() => {});
  }
}

async function main() {
  if (!existsSync(CREATOR_DIR)) mkdirSync(CREATOR_DIR, { recursive: true });
  if (!existsSync(ARTICLES_DIR)) mkdirSync(ARTICLES_DIR, { recursive: true });

  // Clean up legacy long-form publication files mistakenly synced into creator/.
  for (const file of readdirSync(CREATOR_DIR)) {
    if (file.startsWith('substack-pub-') && file.endsWith('.md')) {
      unlinkSync(path.join(CREATOR_DIR, file));
      console.log(`Removed legacy creator duplicate: src/content/creator/${file}`);
    }
  }

  let notes = [];
  let articles = [];

  if (!FORCE_BROWSER) {
    const [notesRes, pubRes] = await Promise.allSettled([
      fetchFromSubstackApi(),
      fetchFromPublicationRss(),
    ]);
    if (notesRes.status === 'fulfilled') {
      notes = notesRes.value;
      console.log(`Fetched ${notes.length} authored Substack Note(s) from public API.`);
    }
    if (pubRes.status === 'fulfilled') {
      articles = pubRes.value;
      console.log(`Fetched ${articles.length} Substack essay(s) from ${PUBLICATION_RSS_URL}.`);
    }
    if (notesRes.status === 'rejected' && pubRes.status === 'rejected') {
      console.warn('Substack API/RSS unavailable, trying external browser...');
      notes = await fetchFromExternalBrowser();
    }
  } else {
    notes = await fetchFromExternalBrowser();
  }

  const existingNotes = loadExistingUrlsAndIds(CREATOR_DIR);
  const freshNotes = notes
    .filter((item) => {
      const urlKey = item.url.replace(/\/+$/, '').toLowerCase();
      return !existingNotes.has(urlKey) && !existingNotes.has(item.id.toLowerCase());
    })
    .slice(0, MAX_ITEMS);

  for (const item of freshNotes) {
    const safeName = item.id.replace(/[^a-z0-9-_]/gi, '-').toLowerCase();
    const outPath = path.join(CREATOR_DIR, `substack-${safeName}.md`);
    const md = [
      '---',
      `title: ${yamlEscape(item.title)}`,
      `description: ${yamlEscape(item.description)}`,
      `pubDate: ${item.pubDate}`,
      'platform: substack',
      `url: ${yamlEscape(item.url)}`,
      `durationOrFormat: ${yamlEscape(item.format)}`,
      'tags:',
      '  - substack',
      '  - commentary',
      'featured: false',
      '---',
      '',
      `> ${item.bodyText.replace(/\r?\n/g, '\n> ')}`,
      '',
      `Posted on [Substack (@${HANDLE})](${item.url}).`,
      '',
    ].join('\n');

    writeFileSync(outPath, md, 'utf8');
    console.log(`Added note: src/content/creator/substack-${safeName}.md (${item.pubDate.slice(0, 10)})`);
  }

  const existingArticles = loadExistingUrlsAndIds(ARTICLES_DIR);
  const freshArticles = articles
    .filter((item) => {
      const urlKey = item.url.replace(/\/+$/, '').toLowerCase();
      return !existingArticles.has(urlKey) && !existingArticles.has(item.slug.toLowerCase());
    })
    .slice(0, MAX_ITEMS);

  for (const article of freshArticles) {
    const outPath = path.join(ARTICLES_DIR, `${article.slug}.md`);
    const tagLines = article.tags.map((t) => `  - ${t}`);
    const md = [
      '---',
      `title: ${yamlEscape(article.title)}`,
      `description: ${yamlEscape(article.description)}`,
      `pubDate: ${article.pubDate}`,
      `category: ${article.category}`,
      'source: substack',
      `externalUrl: ${yamlEscape(article.url)}`,
      'tags:',
      ...tagLines,
      'featured: false',
      '---',
      '',
      article.markdownBody || article.description,
      '',
      `---`,
      '',
      `*Originally published on [Substack](${article.url}).*`,
      '',
    ].join('\n');

    writeFileSync(outPath, md, 'utf8');
    console.log(`Added article: src/content/articles/${article.slug}.md (${article.pubDate.slice(0, 10)})`);
  }

  console.log(
    `\nSubstack sync complete: scanned ${notes.length} Note(s) (+${freshNotes.length} added to creator/) and ${articles.length} Essay(s) (+${freshArticles.length} added to articles/).`,
  );
}

main().catch((err) => {
  console.error('sync:substack failed:', err.message);
  process.exit(1);
});
