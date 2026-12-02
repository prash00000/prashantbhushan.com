# Editorial Personal Site Starter

A fast, selective-SSR Astro personal website with warm paper / cobalt editorial typography (`Source Serif 4` + `Geist`), live Substack & X feed integration, curated music playlists, and a single-file person manifest (`src/config/person.json`).

## 1-Click Deploy on Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fprash00000%2Fprashantbhushan.com&env=SITE_URL,SUBSTACK_FEED_URL,SUBSTACK_HANDLE,SUBSTACK_PROFILE_ID,X_HANDLE&envDescription=Optional%20live%20feed%20and%20site%20URL%20overrides%20for%20your%20own%20profile)

## 1-Command Setup for Any Person

Clone the repo and run the interactive setup CLI to personalize the entire site—name, bio, avatar, social links, playlists, Substack feed (auto-discovers your profile ID), and starter content—in one command:

```sh
git clone https://github.com/prash00000/prashantbhushan.com my-site
cd my-site
npm install
npm run setup
```

### Non-Interactive / JSON Setup

Pass flags or a JSON profile to configure without prompts:

```sh
npm run setup -- --yes --name "Alex Rivera" --role "Engineer & Writer" --location "San Francisco, CA" --handle alexrivera --x alexrivera --substack alexrivera --substack-url https://alexrivera.substack.com --reset-content
```

Or dry-run first to inspect the generated `src/config/person.json`:

```sh
npm run setup -- --yes --name "Alex Rivera" --dry-run
```

## Commands

| Command                | Action                                                       |
| :--------------------- | :----------------------------------------------------------- |
| `npm run setup`        | Interactive 1-command personalizer (`src/config/person.json`) |
| `npm run sync`         | Pull latest Substack Notes/Articles + X posts into content   |
| `npm run sync:substack`| Sync Substack publication RSS + Notes                        |
| `npm run sync:x`       | Sync recent X posts via external browser                     |
| `npm run dev`          | Start local dev server at `localhost:4321`                   |
| `npm run check`        | Run `astro check` TypeScript & template diagnostics          |
| `npm run build`        | Build production Vercel SSR + static output to `./dist/`     |

## Architecture

- **`src/config/person.json`**: Single source of truth for identity, handles, feeds, playlists, bio, and practice areas.
- **`src/config/site.ts`**: Typed wrapper around `person.json` consumed by layouts, SEO metadata, RSS, and live feeds.
- **`src/utils/liveFeed.ts`**: Live Substack Notes/RSS + X RSS bridge fetcher with `s-maxage=900` Vercel edge caching.
- **`src/content/`**: Markdown collections for `articles`, `projects`, and synced `creator` notes.
