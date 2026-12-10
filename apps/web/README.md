<p align="center">
  <img src="../../.github/assets/logo.png" alt="Sora" height="140" />
</p>

<h1 align="center">Sora Web</h1>

<p align="center">The Sora web app, built on the Sora API.</p>

<p align="center">
  <img alt="SvelteKit" src="https://img.shields.io/badge/framework-sveltekit-ff3e00?style=flat-square" />
  <img alt="Bun" src="https://img.shields.io/badge/runtime-bun-f9f1e1?style=flat-square" />
  <img alt="TypeScript" src="https://img.shields.io/badge/lang-typescript-3178c6?style=flat-square" />
</p>

---

## What is Sora Web?

Sora tracks anime with a catalogue, watchlists, and a release calendar. This is its web app: browse, search, and keep your watchlist in the browser.

It talks to the [Sora API](../api) through the typed `@sora/sdk`, so a change to the API that breaks the app fails type-checking before it ships.

## Getting started

The web app lives in the Sora monorepo as `apps/web` and takes the SDK from its Bun workspace. It needs a running [Sora API](../../README.md#getting-started).

Copy `.env.example` to `.env` in this directory. The local API URL is already filled in; copy `WEB_CLIENT_KEY` from `packages/core/.env` so the web app's requests to the API carry the same key.

`bun run dev` from the repository root starts it together with the API.

```sh
bun run --filter @sora/web dev     # only the web app, on :5173
bun run --filter @sora/web check   # type-check with svelte-check
bun run --filter @sora/web build   # production build
```
