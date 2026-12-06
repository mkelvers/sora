<p align="center">
  <img src=".github/assets/logo.png" alt="Sora" height="120" />
</p>

<h1 align="center">Sora</h1>

<p align="center">Anime tracking you host yourself, built on an API you can build on.</p>

<p align="center">
  <img alt="Bun" src="https://img.shields.io/badge/runtime-bun-f9f1e1?style=flat-square" />
  <img alt="TypeScript" src="https://img.shields.io/badge/lang-typescript-3178c6?style=flat-square" />
  <img alt="SvelteKit" src="https://img.shields.io/badge/web-sveltekit-ff3e00?style=flat-square" />
  <img alt="PostgreSQL" src="https://img.shields.io/badge/db-postgres-336791?style=flat-square" />
</p>

Sora is a catalogue, watchlist, and release calendar for anime, run from your own server. Accounts hold any number of profiles, and each profile keeps its own watchlist, progress, and notifications.

The web app is one client of a versioned HTTP API. A scheduler keeps the catalogue current, and a typed SDK, checked against the API's own route definitions, gives your own code the same access the web app has.

- The scheduler follows airing anime within upstream rate limits, and the calendar follows airing times.
- Search and browsing read from Sora's own database and never wait on an upstream service.

## Architecture

| Workspace | Role |
| --- | --- |
| [`@sora/api`](apps/api) | HTTP API and OpenAPI document |
| [`@sora/scheduler`](apps/scheduler) | Follows airing anime and keeps the catalogue current within upstream limits |
| [`@sora/web`](apps/web) | SvelteKit app |
| [`@sora/core`](packages/core) | Database schema, catalogue, scheduler jobs |
| [`@sora/sdk`](packages/sdk) | Typed client |
| [`@sora/shared`](packages/shared) | Helpers shared across workspaces |

## Getting started

Needs [Bun](https://bun.com) 1.4.5+ and Docker.

```sh
git clone https://github.com/mkelvers/sora.git
cd sora
bun install
cp packages/core/.env.example packages/core/.env
cp apps/web/.env.example apps/web/.env
# fill in both, then give the API and scheduler the same settings:
cp packages/core/.env apps/api/.env
cp packages/core/.env apps/scheduler/.env
bun run dev
```

Sign-up is off. Create your account, then sign in at <http://localhost:5173>:

```sh
cd packages/core
bun run auth:create-account yourname
```

## Credits

Sora makes no anime data.

- [AniList](https://anilist.co) for titles, art, scores, relations, and airing schedules.
- [TMDB](https://www.themoviedb.org) for episode details, backdrops, and logos. This product uses the TMDB API but is not endorsed or certified by TMDB.
- [AnimeSchedule.net](https://animeschedule.net) for English dub release times.

## License

Sora is licensed under the [GNU Affero General Public License v3.0](LICENSE).
