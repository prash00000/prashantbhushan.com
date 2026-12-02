import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import readline from 'node:readline/promises';
import { stdin as input, stdout as output } from 'node:process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '..');
const PERSON_PATH = path.join(ROOT_DIR, 'src', 'config', 'person.json');
const CONTENT_DIR = path.join(ROOT_DIR, 'src', 'content');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

function parseArgs(argv) {
  const args = { flags: {}, booleans: new Set() };
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (!token.startsWith('--')) continue;
    const key = token.slice(2);
    const next = argv[i + 1];
    if (!next || next.startsWith('--')) {
      args.booleans.add(key);
    } else {
      args.flags[key] = next;
      i++;
    }
  }
  return args;
}

function normalizeHandle(raw, withAt = true) {
  const clean = String(raw || '').trim().replace(/^@+/, '');
  if (!clean) return '';
  return withAt ? `@${clean}` : clean;
}

function deriveMonogram(name) {
  const parts = String(name || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'ME';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function ensureHttps(urlOrDomain) {
  const raw = String(urlOrDomain || '').trim();
  if (!raw) return '';
  if (/^https?:\/\//i.test(raw)) return raw.replace(/\/+$/, '');
  return `https://${raw.replace(/\/+$/, '')}`;
}

async function discoverSubstackProfileId(handle) {
  const bare = normalizeHandle(handle, false);
  if (!bare) return '';
  try {
    const res = await fetch(`https://substack.com/@${encodeURIComponent(bare)}`, {
      headers: { 'user-agent': 'Mozilla/5.0' },
      signal: AbortSignal.timeout(3500),
    });
    if (!res.ok) return '';
    const html = await res.text();
    const match =
      html.match(/"profile_id"\s*:\s*(\d+)/) ||
      html.match(/"user_id"\s*:\s*(\d+)/) ||
      html.match(/substack\.com\/api\/v1\/reader\/feed\/profile\/(\d+)/);
    return match ? match[1] : '';
  } catch {
    return '';
  }
}

function buildPersonConfig(answers, existing) {
  const name = answers.name || existing.name || 'Alex Rivera';
  const heroGreeting = answers.heroGreeting || existing.heroGreeting || 'Writer, Builder & Thinker';
  const location = answers.location || existing.location || 'Remote';
  const handle = normalizeHandle(answers.handle || existing.handle || name.toLowerCase().replace(/[^a-z0-9]/g, ''), true);
  const xBare = normalizeHandle(answers.xHandle || existing.feeds?.xHandle || '', false);
  const xHandle = xBare ? `@${xBare}` : '';
  const substackBare = normalizeHandle(answers.substackHandle || handle, false);
  const substackUrl = ensureHttps(answers.substackUrl || existing.newsletter?.substackUrl || `https://${substackBare}.substack.com`);
  const substackFeedUrl = substackUrl ? `${substackUrl}/feed` : '';
  const githubUser = normalizeHandle(answers.github || '', false);
  const linkedinUrl = ensureHttps(answers.linkedin || '');
  const instagramBare = normalizeHandle(answers.instagram || '', false);
  const email = String(answers.email || '').trim();
  const playlistUrl = ensureHttps(answers.playlistUrl || '');
  const playlistTitle = String(answers.playlistTitle || '').trim();
  const playlistPlatform = /spotify\.com/i.test(playlistUrl) ? 'Spotify' : 'YouTube Music';

  const heroTagline =
    answers.heroTagline ||
    `Building thoughtful software and writing notes on craft, strategy, and curiosity from ${location}.`;

  const socials = [];
  if (githubUser) socials.push({ name: 'GitHub', href: `https://github.com/${githubUser}`, label: 'GitHub' });
  if (xBare) socials.push({ name: 'X', href: `https://x.com/${xBare}`, label: 'X (Twitter)' });
  if (linkedinUrl) socials.push({ name: 'LinkedIn', href: linkedinUrl, label: 'LinkedIn' });
  if (playlistUrl) socials.push({ name: 'YouTubeMusic', href: playlistUrl, label: playlistPlatform });
  if (substackBare) socials.push({ name: 'Substack', href: `https://substack.com/@${substackBare}`, label: 'Substack' });
  if (instagramBare) socials.push({ name: 'Instagram', href: `https://instagram.com/${instagramBare}`, label: 'Instagram' });
  if (email) socials.push({ name: 'Email', href: `mailto:${email}`, label: 'Email' });

  const isSamePerson = existing.name && name.toLowerCase() === String(existing.name).toLowerCase();
  const playlists = playlistUrl
    ? [
        {
          title: playlistTitle || 'On Rotation',
          curator: name,
          platform: playlistPlatform,
          trackCount: Number(answers.playlistTrackCount || 40),
          description: `Curated tracks on ${playlistPlatform}.`,
          url: playlistUrl,
          sampleTracks: Array.isArray(answers.sampleTracks) && answers.sampleTracks.length > 0
            ? answers.sampleTracks
            : ['Track 01 - Add your favorites in src/config/person.json', 'Track 02 - Add your favorites in src/config/person.json'],
        },
      ]
    : isSamePerson
      ? existing.playlists || []
      : [];

  const roles = Array.isArray(answers.roles) && answers.roles.length > 0
    ? answers.roles
    : [
        {
          key: 'essay',
          label: 'Writing',
          href: '/articles',
          summary: `Long-form essays, field notes, and reflections by ${name}.`,
        },
        {
          key: 'vibecoding',
          label: 'Projects',
          href: '/projects',
          summary: 'Tools, experiments, and software built in the open.',
        },
        {
          key: 'creator',
          label: 'Notes & Curation',
          href: '/content',
          summary: `Substack dispatches${xHandle ? `, X notes (${xHandle})` : ''} & music rotation.`,
        },
        {
          key: 'law',
          label: 'Work & Focus',
          href: '/practice',
          summary: `Areas of focus, research, and collaboration in ${location}.`,
        },
      ];

  return {
    name,
    handle,
    xHandle: xHandle || handle,
    monogram: deriveMonogram(name),
    title: `${name} | ${heroGreeting}`,
    description: answers.description || heroTagline,
    siteUrl: ensureHttps(answers.siteUrl || existing.siteUrl || 'https://example.com'),
    avatarSrc: answers.avatarSrc ?? existing.avatarSrc ?? null,
    location,
    heroGreeting,
    heroTagline,
    contentSubtitle:
      answers.contentSubtitle ||
      `Notes on Substack${xHandle ? `, quick takes on X (${xHandle})` : ''}, and curated playlists.`,
    feeds: {
      substackHandle: substackBare,
      substackProfileId: String(answers.substackProfileId || ''),
      substackFeedUrl,
      xHandle: xBare,
    },
    roles,
    nav: existing.nav || [
      { label: 'Articles', href: '/articles' },
      { label: 'Projects', href: '/projects' },
      { label: 'Content', href: '/content' },
      { label: 'Practice', href: '/practice' },
      { label: 'About', href: '/about' },
    ],
    socials: socials.length > 0 ? socials : existing.socials,
    playlists,
    newsletter: {
      heading: answers.newsletterHeading || 'Weekly Journal',
      description:
        answers.newsletterDescription ||
        `Notes, essays, and new project dispatches from ${name} via Substack.`,
      substackUrl,
      actionUrl: answers.newsletterActionUrl || '',
      placeholderEmail: 'you@domain.com',
    },
    practice: answers.practice || {
      headline: `${heroGreeting}`,
      intro: heroTagline,
      disclaimer:
        'Note: Everything published on this site reflects personal views and ongoing experiments.',
      contactEmail: email ? `mailto:${email}?subject=Hello` : '',
      areas: [
        {
          title: 'Core Work & Craft',
          tag: 'Focus',
          summary: `Primary projects, research, and day-to-day building by ${name}.`,
          deliverables: ['Systems & architecture', 'Open-source releases', 'Written breakdowns'],
        },
        {
          title: 'Writing & Synthesis',
          tag: 'Writing',
          summary: 'Publishing structured essays and weekly dispatches.',
          deliverables: ['Long-form essays', 'Substack weekly notes', 'Reading & music curation'],
        },
      ],
      engagements: [
        {
          title: 'Collaborations',
          cadence: 'Projects · Writing',
          description: 'Open to thoughtful collaborations, builds, and research conversations.',
        },
      ],
    },
    about: answers.about || {
      bioParagraphs: [
        `I'm ${name}, ${heroGreeting.toLowerCase()} based in ${location}.`,
        heroTagline,
        `I publish notes on Substack (${handle})${xHandle ? ` and share quick thoughts on X (${xHandle})` : ''}.`,
      ],
      nowItems: [
        `Building new projects and writing essays from ${location}.`,
        `Publishing weekly notes on Substack (${handle}).`,
        playlistUrl ? `Curating "${playlistTitle || 'On Rotation'}" on ${playlistPlatform}.` : 'Exploring new music and books.',
      ],
    },
  };
}

function resetStarterContent(config) {
  const today = new Date().toISOString().slice(0, 10);
  const dirs = ['articles', 'projects', 'creator'];
  for (const dir of dirs) {
    const fullDir = path.join(CONTENT_DIR, dir);
    if (!existsSync(fullDir)) mkdirSync(fullDir, { recursive: true });
    for (const file of readdirSync(fullDir)) {
      if (file.endsWith('.md') || file.endsWith('.mdx')) {
        unlinkSync(path.join(fullDir, file));
      }
    }
  }

  writeFileSync(
    path.join(CONTENT_DIR, 'articles', 'hello-world.md'),
    `---
title: "Hello, World: Starting This Digital Garden"
description: "Why ${config.name} launched a calm editorial home for essays, projects, and live notes."
pubDate: ${today}
category: "essay"
tags: ["writing", "meta"]
featured: true
---

Welcome to my corner of the internet. I'm **${config.name}** (${config.heroGreeting}) based in ${config.location}.

This site brings together three things in one quiet place:

1. **Long-form essays** that stay readable years later.
2. **Projects** I'm actively building and shipping.
3. **Live notes** synced from Substack${config.xHandle ? ` and X (${config.xHandle})` : ''}.
`,
    'utf8',
  );

  writeFileSync(
    path.join(CONTENT_DIR, 'projects', 'starter-project.md'),
    `---
title: "Personal Editorial Site"
description: "A fast, selective-SSR Astro personal site with live Substack & X feeds and zero bloat."
pubDate: ${today}
status: "active"
tags: ["astro", "typescript", "editorial"]
featured: true
---

Built with Astro, Tailwind CSS, and selective Vercel SSR for live feed caching.
`,
    'utf8',
  );

  writeFileSync(
    path.join(CONTENT_DIR, 'creator', 'welcome-note.md'),
    `---
title: "Setting up shop with live notes & essays"
description: "First dispatch from ${config.name}'s new personal site."
pubDate: ${today}
platform: "substack"
url: "${config.newsletter.substackUrl || 'https://substack.com'}"
tags: ["notes"]
featured: true
---

First dispatch from ${config.name}. Run \`npm run sync\` to pull your latest Substack and X posts automatically.
`,
    'utf8',
  );
}

async function run() {
  const { flags, booleans } = parseArgs(process.argv.slice(2));
  const dryRun = booleans.has('dry-run');
  const existing = existsSync(PERSON_PATH) ? JSON.parse(readFileSync(PERSON_PATH, 'utf8')) : {};

  let answers = {};
  let shouldResetContent = booleans.has('reset-content');

  if (flags.config) {
    const raw = readFileSync(path.resolve(process.cwd(), flags.config), 'utf8');
    answers = JSON.parse(raw);
  } else if (booleans.has('yes')) {
    answers = {
      name: flags.name || 'Alex Rivera',
      heroGreeting: flags.role || 'Engineer, Writer & Builder',
      location: flags.location || 'San Francisco, CA',
      handle: flags.handle || 'alexrivera',
      xHandle: flags.x || 'alexrivera',
      substackHandle: flags.substack || 'alexrivera',
      substackUrl: flags['substack-url'] || 'https://alexrivera.substack.com',
      github: flags.github || 'alexrivera',
      email: flags.email || 'hello@alexrivera.dev',
      siteUrl: flags['site-url'] || 'https://alexrivera.dev',
    };
  } else {
    const rl = readline.createInterface({ input, output });
    try {
      console.log('\n✨ One-Click Personal Site Setup\nPress Enter to keep defaults.\n');
      const ask = async (label, fallback = '') => {
        const suffix = fallback ? ` [${fallback}]` : '';
        const val = (await rl.question(`${label}${suffix}: `)).trim();
        return val || fallback;
      };

      answers.name = await ask('Full Name', existing.name);
      answers.heroGreeting = await ask('Role / Tagline (e.g. Designer, Writer & Builder)', existing.heroGreeting);
      answers.location = await ask('Location', existing.location);
      answers.heroTagline = await ask('Short 1-2 sentence intro', '');
      answers.handle = await ask('Primary Handle', existing.handle);
      answers.xHandle = await ask('X (Twitter) Handle (optional)', existing.feeds?.xHandle || '');
      answers.substackHandle = await ask('Substack Profile Handle', existing.feeds?.substackHandle || '');
      answers.substackUrl = await ask('Substack Publication URL', existing.newsletter?.substackUrl || '');
      answers.github = await ask('GitHub Username (optional)', '');
      answers.linkedin = await ask('LinkedIn URL (optional)', '');
      answers.email = await ask('Contact Email (optional)', '');
      answers.playlistUrl = await ask('Featured Playlist URL (YouTube Music / Spotify, optional)', existing.playlists?.[0]?.url || '');
      if (answers.playlistUrl) {
        answers.playlistTitle = await ask('Playlist Title', existing.playlists?.[0]?.title || 'On Rotation');
      }

      const avatarInput = await ask('Avatar path (local file) or URL (Enter to keep current)', '');
      if (avatarInput) {
        if (/^https?:\/\//i.test(avatarInput)) {
          answers.avatarSrc = avatarInput;
        } else if (existsSync(path.resolve(process.cwd(), avatarInput))) {
          const ext = path.extname(avatarInput) || '.jpg';
          const dest = path.join(PUBLIC_DIR, `avatar${ext}`);
          if (!dryRun) {
            if (!existsSync(PUBLIC_DIR)) mkdirSync(PUBLIC_DIR, { recursive: true });
            copyFileSync(path.resolve(process.cwd(), avatarInput), dest);
          }
          answers.avatarSrc = `/avatar${ext}`;
        }
      }

      const resetAns = await ask('Replace sample articles/projects with clean starter posts? (y/N)', 'N');
      shouldResetContent = /^y(es)?$/i.test(resetAns);
    } finally {
      rl.close();
    }
  }

  if (answers.substackHandle && !answers.substackProfileId) {
    const discovered = await discoverSubstackProfileId(answers.substackHandle);
    if (discovered) {
      answers.substackProfileId = discovered;
      console.log(`✓ Auto-discovered Substack profile ID: ${discovered}`);
    }
  }

  const nextConfig = buildPersonConfig(answers, existing);

  if (dryRun) {
    console.log('\n[dry-run] Generated src/config/person.json preview:');
    console.log(JSON.stringify(nextConfig, null, 2));
    if (shouldResetContent) {
      console.log('[dry-run] Would reset src/content/{articles,projects,creator} to starter posts.');
    }
    return;
  }

  writeFileSync(PERSON_PATH, `${JSON.stringify(nextConfig, null, 2)}\n`, 'utf8');
  console.log(`\n✓ Updated ${path.relative(ROOT_DIR, PERSON_PATH)}`);

  if (shouldResetContent) {
    resetStarterContent(nextConfig);
    console.log('✓ Reset sample content with tailored starter article, project & note.');
  }

  console.log('\nNext steps:');
  console.log('  1. npm run sync       # Pull live Substack & X posts');
  console.log('  2. npm run dev        # Preview locally at http://localhost:4321');
  console.log('  3. npm run build      # Verify production build\n');
}

run().catch((err) => {
  console.error('Setup failed:', err);
  process.exit(1);
});
