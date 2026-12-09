# Diogo Pires — Portfolio

Personal portfolio site for Diogo Pires, Software Engineering student and
full-stack developer. Built with [Astro](https://astro.build) and deployed
on Cloudflare Pages at [diogo-pires.dev](https://diogo-pires.dev).

## Features

- **Editorial/Swiss-inspired design** — numbered index sections, hairline
  grid layout, Archivo + JetBrains Mono typography, ink/paper/accent palette
- **Light & dark themes** — manual toggle, persisted per visitor, no flash
  on load
- **Command palette** (`⌘K` / `Ctrl+K`) — jump to any page or action by
  typing
- **Client-side page transitions** via Astro's `ClientRouter`
- **Live GitHub data** — the home page pulls your most recently updated
  public repo straight from the GitHub API
- **Sortable, filterable skills table** with animated proficiency bars
- Scroll progress indicator, animated stat counters, and a copy-to-clipboard
  email on the contact page

## Project structure

```text
/
├── public/
│   ├── favicon.svg / favicon.ico   # Site favicon
│   └── og-image.jpg                # Social share preview image
├── worker/                         # Cloudflare Worker: serves dist/ and runs the Hexterra relay
│   ├── index.ts                    # Entry point and the HexterraRelay Durable Object
│   └── rooms.ts                    # Relay logic (plain TS, unit-tested)
├── wrangler.jsonc                  # Worker config: assets, Durable Object, custom domain
├── src/
│   ├── assets/
│   │   └── profile.jpg             # Profile photo (processed by Astro's Image component)
│   ├── hexterra/                   # Hexterra, the 3D board game at /hexterra/
│   │   ├── core/                   # Rules, board graph and bots: plain TS, no Three.js, unit-tested
│   │   ├── net/                    # Sessions: local hot-seat, online rooms through the WebSocket relay in worker/
│   │   ├── ui/                     # Main menu, tutorial coach, game HUD (DOM)
│   │   ├── audio/                  # Synthesised music and sound effects (Web Audio)
│   │   ├── render/                 # Three.js: HDRI lighting, ocean, sculpted tiles, props, pieces
│   │   └── main.ts                 # Wires core, render and the HUD together
│   ├── layouts/
│   │   └── Layout.astro            # Shared header, footer, theme toggle, command palette
│   └── pages/
│       ├── index.astro             # Home — hero, about, highlights, tech stack
│       ├── hexterra/index.astro    # Full-screen game page (no shared Layout)
│       ├── skills.astro            # Technical stack table
│       ├── experience.astro        # Work experience
│       ├── academic.astro          # Education & certifications timeline
│       └── contact.astro           # Contact links
└── astro.config.mjs
```

Each file in `src/pages/` is a route based on its file name (Astro's
file-based routing).

## Commands

All commands run from the project root:

| Command             | Action                                       |
| :------------------- | :-------------------------------------------- |
| `npm install`         | Install dependencies                          |
| `npm run dev`          | Start the local dev server at `localhost:4321` |
| `npm run build`        | Build the production site to `./dist/`        |
| `npm test`             | Run the Hexterra and relay tests (Vitest)     |
| `npm run worker`       | Build and serve site + relay at `localhost:8787` |
| `npm run preview`      | Preview the production build locally          |
| `npm run astro ...`    | Run Astro CLI commands (e.g. `astro check`)   |

Hexterra takes `?seed=<n>` to deal a given board and `?sala=<CODE>` to open
the join screen for an online room. Its HDRI and PBR textures live in
`public/hexterra/` (CC0, Poly Haven; see `CREDITS.md` there).

## Online relay (`worker/`)

Online play in Hexterra goes through a WebSocket relay at `/ws/hexterra`, on the
same Cloudflare Worker that serves the site. A single Durable Object
(`HexterraRelay`) holds the rooms in memory and keeps each host's last snapshot
in its SQLite storage. The relay only forwards messages: the host's browser
still runs the rules and the bots, and sends each guest its redacted state. A
reload (or a relay restart) doesn't lose the game: the host's browser keeps the
room's secret token in `localStorage` and resumes the room from `?sala=<CODE>`.

- Rooms have a 5-character code and at most 3 guests; messages up to 512 KB.
- If the host drops, the room waits 3 minutes (`hostAway` to the guests).
- Idle rooms close after 2 hours; connections silent for 75 s are dropped;
  snapshots older than 7 days are deleted.
- Only the site's own origin (and `localhost:4321` / `localhost:8787`) may
  connect.

Locally, `npm run worker` serves the built site and the relay at
`http://localhost:8787`. To use `npm run dev` (hot reload) with online play,
run `npm run worker` alongside it and create a `.env` with
`PUBLIC_RELAY_URL=http://localhost:8787` (see `.env.example`).

## Deployment

Cloudflare Workers Builds deploys on every push to `main`: build command
`npm run build`, deploy command `npx wrangler deploy` (configuration in
`wrangler.jsonc`, Node from `.node-version`). The custom domain
`diogo-pires.dev` is declared there too.

The `CI and GitHub Pages redirect` workflow (`.github/workflows/deploy.yml`)
runs the tests and build on every push and pull request, and on `main` it
publishes `redirect/` to GitHub Pages so `diogopires2003.github.io/<path>`
redirects to `diogo-pires.dev/<path>`.
