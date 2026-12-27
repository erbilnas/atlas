# Atlas

Atlas is a personal media hub for `atlas.erbilnas.com`. It aggregates games, books, movies, TV, board games, and theater into one local library.

## Sources

| Collection | Source | Notes |
| --- | --- | --- |
| Games | HowLongToBeat | Library lists, playtime, ratings, covers |
| Achievements | Exophase | Linked onto games by normalized title |
| Books | Goodreads CSV | CLI import or admin upload |
| Movies and TV | Trakt.tv + TMDB | Skipped when `TRAKT_CLIENT_ID` is missing |
| Board games | BoardGameGeek XML API2 | Skipped when `BGG_API_TOKEN` is missing |
| Theater | tiyatrolar.com.tr | Public watched and watchlist pages |

Local notes, tags, extra playtime, custom dates, and favorites live in `user_extensions`. Sync jobs never overwrite or delete those rows.

## Stack

- Astro 5 with server output and the Node standalone adapter
- React 19 islands for library filters and the admin panel
- Tailwind CSS v4
- SQLite via `better-sqlite3` and Drizzle ORM, WAL enabled
- Local WebP image cache served from `/api/images/[id]`

## Setup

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

## Scripts

- `npm run dev` start the development server
- `npm run build` production build
- `npm start` run the standalone Node server
- `npm run typecheck` Astro and TypeScript checks
- `npm test` Vitest unit tests

## Environment

Copy `.env.example` and fill in secrets locally. Do not commit `.env`.

Required for admin access:

- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `SESSION_SECRET`
- `GITHUB_ADMIN_LOGIN` (defaults to `erbilnas`)

Optional source credentials:

- `TRAKT_CLIENT_ID` and `TMDB_API_KEY`
- `BGG_API_TOKEN`

Public profile identifiers have defaults in `.env.example`.

## Docker

```bash
docker build -t atlas .
docker run --rm -p 3000:3000 --env-file .env -v atlas-data:/app/data atlas
```

The container binds `HOST=0.0.0.0` and `PORT=3000`, and stores data in `/app/data`.

## Health

`GET /api/health` returns database status, item counts by type, and the latest sync timestamps.
