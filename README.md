# Atlas

Atlas is a personal media hub for `atlas.erbilnas.com`. It aggregates games, books, movies, TV shows, board games, and theater into one local library. `/movies` and `/tv` are separate collections. `/screen` redirects to `/movies`. Global search is available from every page. `/up-next` suggests titles from the backlog and watchlist. `/achievements` summarizes stored Exophase game totals.

## Sources

| Collection | Source | Notes |
| --- | --- | --- |
| Games | HowLongToBeat | Library lists, playtime, ratings, covers |
| Achievements | Exophase | Linked onto games by normalized title, including edition and platform suffixes, publisher prefixes, HLTB catalog tags such as `(DLC)` or `(Demo)`, and parenthetical years when the year agrees with the HLTB release year. On startup Atlas recomputes those links from rows already stored in SQLite when the matcher version changes. |
| Books | Goodreads CSV | CLI import or admin upload |
| Movies and TV shows | Trakt.tv + TMDB | Public sync is used until Trakt OAuth is connected. After `/admin` OAuth, Atlas reads the complete library from `/sync/*`. Watched TV shows use `extended=full,progress` so season and episode progress can mark unfinished series as in progress. Cast, crew, and full season catalogs hydrate when an item page opens, with a short timeout, in-flight deduplication, and a global rate limit. A small post-sync backfill fills in-progress TV shows first. Hydrated season data is kept across syncs unless `last_watched_at`, `last_updated_at`, or `aired_episodes` changes. Skipped when `TRAKT_CLIENT_ID` is missing |
| Board games | BoardGameGeek XML API2 | Skipped when `BGG_API_TOKEN` is missing |
| Theater | tiyatrolar.com.tr | Public watched and watchlist pages. Admin HTML import is available if the live fetch is blocked |
| Steam | Steam Web API | Owned library, wishlist, and store metadata live in separate Steam tables. Owned games link to HowLongToBeat items by title when the match is unique. Wishlist and store browse work without a key. Owned library needs `STEAM_API_KEY` |

Local notes, tags, extra playtime, custom dates, and favorites live in `user_extensions`. Sync jobs never overwrite or delete those rows.

## Stack

- Astro 7 with server output and the Node standalone adapter
- React 19 islands for library filters and the admin panel
- npm overrides for `parse5`, `css-what`, and `domutils` until cheerio ships those patched parser dependencies. `vendor/domutils-compat` re-exports patched `domutils` and restores `isTag` for cheerio 1.2
- Tailwind CSS v4
- SQLite via `better-sqlite3` and Drizzle ORM, WAL enabled
- Local WebP image cache served from `/api/images/[id]`

## Setup

Atlas requires Node 26 (`>=26`).

```bash
cp .env.example .env
npm install
npm run dev
```

The app listens on `http://localhost:3000`. SQLite and cached images are stored under `ATLAS_DATA_DIR` (default `./data`).

### Goodreads import

```bash
npm run import:goodreads -- ./goodreads_export.csv
```

You can also upload the same CSV from `/admin` after GitHub sign-in.

Goodreads CSV exports do not include cover URLs. Atlas first asks Open Library for a large ISBN cover (`default=false`). Books that still have no cover are filled by a backfill job: ISBN lookup, then title and author, using Open Library Covers and the Google Books volumes API. The job starts after each CSV import, runs during the daily scheduler, and can be started from the **Backfill book covers** button on `/admin`. Admin and import runs happen in the background; `/admin` shows found and still-missing counts when the job finishes. Chosen files are stored in the existing `/api/images` cache.

### Admin import fallbacks

If a datacenter IP is blocked by Cloudflare or a WAF, an authenticated admin can push source payloads directly:

- `POST /api/admin/import/exophase` with `{ "games": [...] }` or a raw Exophase games array
- `POST /api/admin/import/tiyatrolar` with `{ "watchedHtml": "...", "watchlistHtml": "..." }`

Both routes require the same admin session and origin check as the Goodreads upload.

## Scripts

- `npm run dev` start the development server
- `npm run build` production build
- `npm start` run the standalone Node server
- `npm run typecheck` Astro and TypeScript checks
- `npm test` Vitest unit tests
- `npm run import:goodreads -- ./goodreads_export.csv` import a Goodreads CSV
- `npm run backfill:covers` look up missing book covers

## Environment

Copy `.env.example` and fill in secrets locally. Do not commit `.env`.

Required for admin access:

- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `SESSION_SECRET`
- `GITHUB_ADMIN_LOGIN` (defaults to `erbilnas`)
- `PUBLIC_SITE_URL` set to the public origin, for example `https://atlas.erbilnas.com`

### Production smoke check

After deploy, confirm GitHub login and the admin Goodreads upload against the public host:

```bash
curl -sI "https://atlas.erbilnas.com/api/auth/login" | grep -i '^location:'
```

The `redirect_uri` query value must be `https://atlas.erbilnas.com/api/auth/callback`. Then sign in at `/admin` and upload a Goodreads CSV. The upload must succeed instead of returning `403 Cross-site POST form submissions are forbidden`.

Optional source credentials:

- `TRAKT_CLIENT_ID` and `TMDB_API_KEY`
- `TRAKT_CLIENT_SECRET` for Trakt OAuth. Register the callback URL `https://atlas.erbilnas.com/api/admin/trakt/callback` on the Trakt app, then connect from `/admin`.
- `BGG_API_TOKEN`
- `STEAM_API_KEY` for the owned Steam library. `STEAM_ID` defaults to `76561198056922244`. Wishlist and store metadata still sync without a key.
- `GOOGLE_BOOKS_API_KEY` is optional. Cover backfill uses the keyless Google Books quota when it is unset.

Trakt OAuth tokens are encrypted at rest in SQLite with AES-256-GCM. The public `/users/:username/*` endpoints remain the fallback until an admin connects Trakt.

Public profile identifiers have defaults in `.env.example`.

### Daily sync

The standalone server runs one scheduled sync inside the app process. Defaults are HowLongToBeat, Trakt, and Steam. BoardGameGeek is included only when `BGG_API_TOKEN` is set. Goodreads stays CSV-only. After the source syncs, Atlas retries book covers that are still missing, with a per-book backoff so dead ends are not retried every day. Exophase and tiyatrolar stay manual because those hosts return 403 from the server.

- `ATLAS_SYNC_SCHEDULE` defaults to on in production, including the Docker entrypoint `node ./server.mjs`. Set `off`, `false`, or `0` to disable the timer. `astro dev` and `astro preview` skip the timer unless this is explicitly set to `on`.
- `ATLAS_SYNC_INTERVAL_HOURS` defaults to `24` and is clamped to 1 through 168.

The next run is based on the last recorded scheduled finish time, so a container restart does not start another sync immediately. Admin shows the schedule. The public overview still shows a single last-sync date.

## Docker

```bash
docker build -t atlas .
docker run --rm -p 3000:3000 --env-file .env -v atlas-data:/app/data atlas
```

The container binds `HOST=0.0.0.0` and `PORT=3000`, runs as the `node` user, and stores data in `/app/data`. If a named volume or bind mount was created by an earlier root image, run `chown -R node:node` on that volume before starting the new container.

## Health

`GET /api/health` returns database status, item counts by type, the latest sync timestamps, and the daily schedule. The same snapshot is rendered as HTML at `/health`.
