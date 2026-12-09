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
├── src/
│   ├── assets/
│   │   └── profile.jpg             # Profile photo (processed by Astro's Image component)
│   ├── estudios/                   # Private study calendar at /estudios/ (vanilla TS, talks to portfolio-api)
│   ├── hexterra/                   # Hexterra, the 3D board game at /hexterra/
│   │   ├── core/                   # Rules, board graph and bots: plain TS, no Three.js, unit-tested
│   │   ├── net/                    # Sessions: local hot-seat, online rooms through the portfolio-api WebSocket relay
│   │   ├── ui/                     # Main menu, tutorial coach, game HUD (DOM)
│   │   ├── audio/                  # Synthesised music and sound effects (Web Audio)
│   │   ├── render/                 # Three.js: HDRI lighting, ocean, sculpted tiles, props, pieces
│   │   └── main.ts                 # Wires core, render and the HUD together
│   ├── layouts/
│   │   └── Layout.astro            # Shared header, footer, theme toggle, command palette
│   └── pages/
│       ├── index.astro             # Home — hero, about, highlights, tech stack
│       ├── hexterra/index.astro    # Full-screen game page (no shared Layout)
│       ├── estudios/index.astro    # Study calendar (no shared Layout, unlinked, noindex)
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
| `npm test`             | Run the Hexterra rule tests (Vitest)          |

| `npm run preview`      | Preview the production build locally          |
| `npm run astro ...`    | Run Astro CLI commands (e.g. `astro check`)   |

Hexterra takes `?seed=<n>` to deal a given board and `?sala=<CODE>` to open
the join screen for an online room. Its HDRI and PBR textures live in
`public/hexterra/` (CC0, Poly Haven; see `CREDITS.md` there).

## Backend (`portfolio-api`)

Online play in Hexterra goes through a WebSocket relay in
[`portfolio-api`](https://github.com/diogopires2003/portfolio-api) (Spring Boot on
Render, Postgres on Neon). The relay only forwards messages: the host's browser
still runs the rules and the bots, and sends each guest its redacted state. It
also keeps the host's last snapshot, so a reload (or a Render restart) doesn't
lose the game: the host's browser keeps the room's secret token in
`localStorage` and resumes the room from `?sala=<CODE>`.

The site reads the backend URL from `PUBLIC_API_URL`:

- Local: create a `.env` file with `PUBLIC_API_URL=http://localhost:8080` (see
  `.env.example`) and run `portfolio-api` locally.
- Production: set as an environment variable of the Cloudflare Pages project
  (`https://portfolio-api-5py5.onrender.com`, the Render service).

`/estudios/` is a private, single-user study calendar (practicals, exams,
deadlines) on the same backend. It isn't linked from the site and carries
`noindex`; it asks for the password configured in `portfolio-api`
(`ESTUDIOS_PASSWORD_HASH`), keeps the returned token in `localStorage` and
shows dates in `Europe/Madrid`.

Render's free plan sleeps after 15 minutes without traffic and takes about a
minute to wake up: `/hexterra/` pings `/healthz` on load to start waking it,
and the online lobby says so while it connects.

## Deployment

Cloudflare Pages builds and publishes the site on every push to `main`
(Git integration: build command `npm run build`, output `dist`, Node from
`.node-version`, and `PUBLIC_API_URL` set in the project's environment
variables). Pull requests get preview URLs.

The `CI and GitHub Pages redirect` workflow (`.github/workflows/deploy.yml`)
runs the tests and build on every push and pull request, and on `main` it
publishes `redirect/` to GitHub Pages so `diogopires2003.github.io/<path>`
redirects to `diogo-pires.dev/<path>`.
