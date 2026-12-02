import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PERSON_PATH = path.join(ROOT_DIR, 'src', 'config', 'person.json');
const personConfig = existsSync(PERSON_PATH) ? JSON.parse(readFileSync(PERSON_PATH, 'utf8')) : {};
const CREATOR_DIR = path.join(ROOT_DIR, 'src', 'content', 'creator');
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

function loadExistingUrlsAndIds() {
  const keys = new Set();
  if (!existsSync(CREATOR_DIR)) return keys;
  for (const file of readdirSync(CREATOR_DIR)) {
    if (!file.endsWith('.md')) continue;
    const raw = readFileSync(path.join(CREATOR_DIR, file), 'utf8');
    for (const m of raw.matchAll(/url:\s*"?([^"\r\n]+)"?/gi)) {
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

    const isNote = item.type === 'comment' && contextType === 'note';
    const isPost = item.type === 'post';
    if (!isNote && !isPost) continue;

    const rawDate = item.context?.timestamp || item.comment?.date || item.post?.post_date;
    const pubDate = rawDate ? new Date(rawDate) : new Date();
    if (Number.isNaN(pubDate.valueOf())) continue;

    if (isPost && item.post?.canonical_url) {
      const title = cleanText(item.post.title || 'Substack Essay');
      const description = cleanText(item.post.subtitle || item.post.truncated_body_text || title);
      parsed.push({
        id: String(item.entity_key || pubDate.valueOf()),
        url: item.post.canonical_url,
        pubDate: pubDate.toISOString().replace(/\.\d{3}Z$/, 'Z'),
        title,
        description,
        bodyText: item.post.subtitle || item.post.truncated_body_text || title,
        format: 'Post',
      });
    } else if (isNote && item.entity_key && item.comment?.body) {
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

function decodeXml(str) {
  return String(str || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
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
    const url = decodeXml(getTag('link'));
    const rawDate = decodeXml(getTag('pubDate'));
    const description = decodeXml(getTag('description')) || title;
    if (!title || !url) continue;
    const pubDate = rawDate ? new Date(rawDate) : new Date();
    if (Number.isNaN(pubDate.valueOf())) continue;
    const slug = url.split('/p/')[1]?.replace(/[^a-z0-9-_]/gi, '') || String(pubDate.valueOf());
    parsed.push({
      id: `pub-${slug}`,
      url,
      pubDate: pubDate.toISOString().replace(/\.\d{3}Z$/, 'Z'),
      title,
      description,
      bodyText: description,
      format: 'Article',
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
  let items = [];
  if (!FORCE_BROWSER) {
    const [notesRes, pubRes] = await Promise.allSettled([
      fetchFromSubstackApi(),
      fetchFromPublicationRss(),
    ]);
    if (notesRes.status === 'fulfilled') {
      items.push(...notesRes.value);
      console.log(`Fetched ${notesRes.value.length} authored Substack Note(s) from public API.`);
    }
    if (pubRes.status === 'fulfilled') {
      items.push(...pubRes.value);
      console.log(`Fetched ${pubRes.value.length} Substack article(s) from ${PUBLICATION_RSS_URL}.`);
    }
    if (notesRes.status === 'rejected' && pubRes.status === 'rejected') {
      console.warn('Substack API/RSS unavailable, trying external browser...');
      items = await fetchFromExternalBrowser();
    }
  } else {
    items = await fetchFromExternalBrowser();
  }

  const existing = loadExistingUrlsAndIds();
  const fresh = items
    .filter((item) => {
      const urlKey = item.url.replace(/\/+$/, '').toLowerCase();
      return !existing.has(urlKey) && !existing.has(item.id.toLowerCase());
    })
    .slice(0, MAX_ITEMS);

  for (const item of fresh) {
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
    console.log(`Added: src/content/creator/substack-${safeName}.md (${item.pubDate.slice(0, 10)})`);
  }

  console.log(`\nSubstack sync complete: scanned ${items.length} authored item(s), added ${fresh.length} new markdown file(s).`);
}

main().catch((err) => {
  console.error('sync:substack failed:', err.message);
  process.exit(1);
});
