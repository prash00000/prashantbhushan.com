# Prashant Bhushan (`prashantbhushan.com`)

**Lawyer, Vibe Coder & Thinker** — Uttar Pradesh, India.

Law, litigation, strategy & building big. This is the source code for [prashantbhushancom.vercel.app](https://prashantbhushancom.vercel.app), bringing together constitutional & Article 21 fair-trial research, civic legal-tech & offline-first software, live Substack & X dispatches, and curated music playlists in a calm editorial layout (`Source Serif 4` + `Geist`).

## Digital Presence

| Platform | Link | Focus |
| :--- | :--- | :--- |
| **Website** | [prashantbhushancom.vercel.app](https://prashantbhushancom.vercel.app) | Essays, projects, practice notes & live feed |
| **Substack (Publication)** | [lisprashant.substack.com](https://lisprashant.substack.com) | Weekly journal & long-form legal/tech dispatches |
| **Substack (Notes)** | [@prashantbasthana](https://substack.com/@prashantbasthana) | High Court commentary, boundaries & short notes |
| **X (Twitter)** | [@Embargoliving](https://x.com/Embargoliving) | Real-time legal takes & open-source notes |
| **GitHub** | [github.com/prash00000](https://github.com/prash00000) | Civic legal-tech & offline-first ERP builds |
| **LinkedIn** | [prashant-bhushan-law](https://www.linkedin.com/in/prashant-bhushan-law/) | Legal research & professional profile |
| **Instagram** | [@prashantbasthana](https://instagram.com/prashantbasthana) | Personal updates |
| **YouTube Music** | [International Songs Only](https://music.youtube.com/playlist?list=PLWxPb8fPIedU) · [Indian: Chill & Late-Night](https://music.youtube.com/playlist?list=PLC6YtkuAEOHM) | Curated A–Z playlists on rotation |
| **Email** | [officeofprashantbhushan@gmail.com](mailto:officeofprashantbhushan@gmail.com) | Legal, civic research & project inquiries |

## Featured Builds

- **UP Civic Grievance Portal** — Bilingual (English & Hindi), zero-storage civic grievance & RTI Form-A escalation tool for Uttar Pradesh statutory workflows.
- **RetailFlow ERP** — Offline-first Windows desktop GST billing, inventory, and accounting workspace for Indian SMBs.
- **GYM-ERP** — Membership, billing, and operations workspace for fitness studios.

---

## Build This Same Site for Yourself (1-Click)

Want the exact same editorial personal site with live Substack/X syncing?

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https%3A%2F%2Fgithub.com%2Fprash00000%2Fprashantbhushan.com&env=SITE_URL,SUBSTACK_FEED_URL,SUBSTACK_HANDLE,SUBSTACK_PROFILE_ID,X_HANDLE&envDescription=Optional%20live%20feed%20and%20site%20URL%20overrides%20for%20your%20own%20profile)

Or clone and personalize everything—name, bio, avatar, social links, playlists, Substack feed (with automatic profile ID discovery), and starter content—in one command:

```sh
git clone https://github.com/prash00000/prashantbhushan.com my-site
cd my-site
npm install
npm run setup
```

Non-interactive setup is also supported:

```sh
npm run setup -- --yes --name "Alex Rivera" --role "Engineer & Writer" --location "San Francisco, CA" --handle alexrivera --x alexrivera --substack alexrivera --substack-url https://alexrivera.substack.com --reset-content
```

## Commands

| Command | Action |
| :--- | :--- |
| `npm run dev` | Start local dev server at `localhost:4321` |
| `npm run sync` | Pull latest Substack Notes/Articles + X posts into `src/content/creator/` |
| `npm run sync:substack` | Sync `lisprashant.substack.com/feed` + Substack Notes |
| `npm run sync:x` | Sync recent `@Embargoliving` X posts via external browser |
| `npm run setup` | Reconfigure `src/config/person.json` for any person in one command |
| `npm run check` | Run `astro check` diagnostics |
| `npm run build` | Build selective-SSR Vercel output to `./dist/` |

## Architecture

- **[src/config/person.json](src/config/person.json)**: Single source of truth for identity, handles, feeds, playlists, bio, and practice areas.
- **[src/config/site.ts](src/config/site.ts)**: Typed wrapper consumed across layouts, SEO metadata, RSS, and live feeds.
- **[src/utils/liveFeed.ts](src/utils/liveFeed.ts)**: Live Substack Notes/RSS + X RSS bridge fetcher with `s-maxage=900` Vercel edge caching.
- **[src/content/](src/content/)**: Markdown collections for `articles`, `projects`, and synced `creator` notes.
