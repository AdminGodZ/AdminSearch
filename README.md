<p align="center">
  <img src="assets/logo/adminsearch-banner.svg" alt="AdminSearch — self-hosted private search" width="100%">
</p>

<p align="center">
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-3a3a3a?style=for-the-badge&labelColor=000000&logo=nextdotjs&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-3a3a3a?style=for-the-badge&labelColor=000000&logo=react&logoColor=white">
  <img alt="TypeScript 7" src="https://img.shields.io/badge/TypeScript-7-3a3a3a?style=for-the-badge&labelColor=000000&logo=typescript&logoColor=white">
  <img alt="Backend: SearXNG" src="https://img.shields.io/badge/Backend-SearXNG-3a3a3a?style=for-the-badge&labelColor=000000&logo=searxng&logoColor=white">
  <img alt="Deploy: Docker" src="https://img.shields.io/badge/Deploy-Docker-3a3a3a?style=for-the-badge&labelColor=000000&logo=docker&logoColor=white">
</p>

<p align="center">
  <b>Search like you own the place.</b><br>
  <sub>Self-hosted metasearch built with Next.js, native web and image search engines and a private SearXNG instance. No accounts, no tracking, no analytics.</sub>
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> &nbsp;·&nbsp;
  <a href="#inside">Inside</a> &nbsp;·&nbsp;
  <a href="#configuration">Configuration</a> &nbsp;·&nbsp;
  <a href="#self-hosting">Self-hosting</a> &nbsp;·&nbsp;
  <a href="#railway">Railway</a> &nbsp;·&nbsp;
  <a href="THEMES.md">Themes</a>
</p>

<br>

<p align="center">
  <img src="./public/adminsearch-home-light.png" alt="AdminSearch home page in light mode" width="49%" />&thinsp;<img src="./public/adminsearch-home-dark.png" alt="AdminSearch home page in dark mode" width="49%" />
</p>

<br>

## Quick start

```bash
git clone https://github.com/AdminGodZ/AdminSearch.git && cd AdminSearch
cp .env.example .env
# set NEXT_PUBLIC_APP_URL, and SEARXNG_SECRET to the output of: openssl rand -hex 32
docker compose up -d --build
```

That starts AdminSearch, SearXNG, Valkey and Caddy. Open the URL you set in
`NEXT_PUBLIC_APP_URL`.

> [!TIP]
> Caddy binds to `127.0.0.1:80` by default. Set `PUBLIC_BIND_ADDRESS=0.0.0.0`
> only when the port should be reachable from outside the server.

## Inside

<table>
  <tr>
    <th align="left" width="33%">Search</th>
    <th align="left" width="33%">Privacy</th>
    <th align="left" width="33%">Interface</th>
  </tr>
  <tr valign="top">
    <td>Native web and image search and SearXNG-powered videos and news with configurable engines, language and result behavior.</td>
    <td>Every query is proxied server-side. No user accounts, tracking profiles or client-side analytics, plus an optional outgoing proxy pool for SearXNG.</td>
    <td>English and German localization. Light, dark and system appearance with <a href="THEMES.md">named color themes</a>. Vercel is the default palette.</td>
  </tr>
  <tr>
    <th align="left">Self-hosting</th>
    <th align="left">Rate limiting</th>
    <th align="left">Platforms</th>
  </tr>
  <tr valign="top">
    <td>One Docker Compose stack: AdminSearch, SearXNG, Valkey and Caddy.</td>
    <td>Redis/Valkey-backed limits for search and autocomplete, with shared pagination continuations.</td>
    <td>Separate Docker images for Railway and similar platforms.</td>
  </tr>
</table>

<p align="center">
  <sub>
    <img src="https://cdn.simpleicons.org/nextdotjs/black/white" alt="" width="14" align="center" />&nbsp;Next.js 16 &nbsp;·&nbsp;
    next-intl 4 &nbsp;·&nbsp;
    <img src="https://cdn.simpleicons.org/react/61DAFB" alt="" width="14" align="center" />&nbsp;React 19 &nbsp;·&nbsp;
    <img src="https://cdn.simpleicons.org/typescript/3178C6" alt="" width="14" align="center" />&nbsp;TypeScript 7 &nbsp;·&nbsp;
    <img src="https://cdn.simpleicons.org/tailwindcss/06B6D4" alt="" width="14" align="center" />&nbsp;Tailwind CSS &nbsp;·&nbsp;
    <img src="https://cdn.simpleicons.org/shadcnui/black/white" alt="" width="14" align="center" />&nbsp;shadcn/ui &nbsp;·&nbsp;
    <img src="https://cdn.simpleicons.org/searxng/3050FF" alt="" width="14" align="center" />&nbsp;SearXNG &nbsp;·&nbsp;
    <img src="https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/valkey.svg" alt="" width="14" align="center" />&nbsp;Valkey &nbsp;·&nbsp;
    <img src="https://cdn.simpleicons.org/caddy/1F88C0" alt="" width="14" align="center" />&nbsp;Caddy
  </sub>
</p>

## Local development

Requires Node.js 26 with npm, and Docker with Docker Compose.

```bash
npm install
cp .env.example .env              # set SEARXNG_SECRET (openssl rand -hex 32)
docker compose up -d searxng-core valkey
npm run dev                       # http://localhost:3000
```

<details>
<summary>Scripts</summary>
<br>

| Script              |                                |
| :------------------ | :----------------------------- |
| `npm run dev`       | Development server             |
| `npm run typecheck` | TypeScript check               |
| `npm run build`     | Typecheck and production build |
| `npm run start`     | Serve the production build     |
| `npm test`          | Node test suite                |
| `npm run lint`      | Biome checks                   |
| `npm run engines`   | Query the native engines (CLI) |
| `npm run format`    | Biome formatting               |

</details>

## Configuration

| Variable                        | Default                          |                                                |
| :------------------------------ | :------------------------------- | :--------------------------------------------- |
| `NEXT_PUBLIC_APP_URL`           | `http://localhost:3000`          | Public URL, embedded at build time             |
| `SEARXNG_INTERNAL_URL`          | `http://127.0.0.1:8080`          | Private SearXNG endpoint                       |
| `WEB_SEARCH_BACKEND`            | `native`                         | `native` engines or `searxng` for web results  |
| `WEB_SEARCH_FALLBACK`           | `searxng`                        | `none` turns off the SearXNG fallback          |
| `ENGINE_SELECTORS_DIR`          | —                                | Hot-reloaded selector overrides                |
| `SEARXNG_SECRET`                | —                                | Required. Generate with `openssl rand -hex 32` |
| `RATE_LIMIT_REDIS_URL`          | —                                | Redis/Valkey for rate limiting                 |
| `SEARCH_CONTINUATION_REDIS_URL` | —                                | Redis/Valkey for pagination continuations      |
| `SEARXNG_OUTGOING_PROXY_URLS`   | —                                | Optional outgoing proxy pool, one URL per line |
| `VALKEY_IMAGE`                  | `docker.io/valkey/valkey:latest` | Valkey image for Compose                       |

See [`.env.example`](.env.example) for every setting, including rate-limit
windows, continuation lifetimes, DNS and Caddy binding.

<details>
<summary>Outgoing proxy pool</summary>
<br>

`SEARXNG_OUTGOING_PROXY_URLS` takes a newline-separated list of trusted
`http://`, `https://`, `socks5://` or `socks5h://` proxy URLs. SearXNG
distributes requests across the pool and uses another proxy when retrying an
HTTP failure. Proxy credentials stay in runtime-only configuration and are
never written to source control or application logs.

> [!WARNING]
> The proxy operator can observe outbound search traffic. Use a provider you
> trust.

</details>

<details>
<summary>Pagination continuations</summary>
<br>

`SEARCH_CONTINUATION_REDIS_URL` stores opaque pagination continuations in a
shared Redis/Valkey instance. When it is empty, AdminSearch reuses
`RATE_LIMIT_REDIS_URL`; when neither is configured, a bounded process-local
store keeps single-instance development working.

</details>

<details>
<summary>Native engines</summary>
<br>

Web and image search use AdminSearch's own DuckDuckGo, Brave, Startpage
and Mojeek adapters in `src/server/engines`. SearXNG handles autocomplete,
videos and news. It also handles web searches when only SearXNG
engines are selected or when `WEB_SEARCH_BACKEND=searxng` is set. If all
selected native engines fail, SearXNG can answer that page as a fallback.
Set `WEB_SEARCH_FALLBACK=none` to disable that fallback.

The Images tab always uses the native image adapters. It never queries
SearXNG, even if web search uses SearXNG or all image providers are
unavailable. The four image providers have their own selections, sessions,
health and cache. Older selections containing retired image engines migrate
to all four native providers. A supported subset or an empty selection stays
as saved.

Web searches show a provisional batch from the first responding engine while
the others finish. The final ranking can change the order. Only the complete
merged response goes into the result cache and supplies a pagination cursor.
The JSON API continues to return a single completed response.

- Every engine request goes through [`impit`](https://github.com/apify/impit),
  which reproduces a real Chrome TLS and HTTP/2 fingerprint, with one fixed
  browser profile, a cookie jar per engine and kept-alive connections.
- Results are merged with weighted reciprocal rank fusion and deduplicated by
  normalized URL (scheme, `www`, tracking parameters, AMP, trailing slashes).
- Identical in-flight queries share one upstream request, and results are
  cached for five minutes, then served stale for up to 30 minutes while they
  refresh.
- Each engine has a latency and success score, a token bucket, and a circuit
  breaker: a challenge page suspends the engine with exponential backoff and
  then lets a single probe through.
- Web result selectors live in `src/server/engines/config/<engine>.json`. To fix a
  broken engine on a running instance, put a corrected `<engine>.json` into
  `ENGINE_SELECTORS_DIR`; it is validated (including every CSS selector) and
  reloaded on change, and an invalid file keeps the last good config. With
  Compose, mount a directory read-only into the `nextjs` service (for example
  `./engine-selectors:/config/engines:ro`) and set
  `ENGINE_SELECTORS_DIR=/config/engines`.

Engine notes:

- Image results are deduplicated by the image URL, so multiple photos from
  one article remain available. Brave supplies up to 60 images in one batch
  and Mojeek supplies its first batch. Startpage and DuckDuckGo can fetch
  further pages. Filters depend on provider support. The image grid requests
  thumbnails first and loads the larger asset in the preview when available.
- Brave cloaks web result links behind encrypted redirects, so AdminSearch
  resolves the top five results of each page with one extra request each.
- Startpage (Anubis) and Mojeek (ALTCHA) sit behind automated
  proof-of-work checks. AdminSearch solves those in small chunks without
  blocking the server and reuses the pass cookie. Human CAPTCHAs are never
  solved; they suspend the engine instead.

Run a query against the engines directly:

```bash
npm run engines -- "rust borrow checker"
npm run engines -- "käsespätzle" --engines duckduckgo,mojeek --lang de --page 2
npm run engines -- "rust" --json
npm run engines -- "fable 5.2" --images --limit 5
```

Engines are meant for personal, low-volume use from a residential
connection. Datacenter IPs see far more challenges.

</details>

The custom SearXNG image is built from `docker.io/searxng/searxng:latest`,
including whenever the Compose stack starts; the Railway Dockerfile uses the
same unpinned base image.

## Self-hosting

Set `NEXT_PUBLIC_APP_URL` and `SEARXNG_SECRET` in `.env`, then:

```bash
docker compose up -d --build
```

Update the service images with:

```bash
docker compose pull valkey caddy
docker compose build --pull searxng-core nextjs
docker compose up -d
```

## Railway

Create three services in one Railway project:

| Service        | Source                                 |
| :------------- | :------------------------------------- |
| `adminsearch`  | This repository, root `Dockerfile`     |
| `searxng-core` | This repository, `/searxng/Dockerfile` |
| Redis          | Railway's managed Redis                |

Configure `adminsearch`:

```text
NEXT_PUBLIC_APP_URL=https://<your-domain>
SEARXNG_INTERNAL_URL=http://searxng-core.railway.internal:8080
RATE_LIMIT_REDIS_URL=${{Redis.REDIS_URL}}
RATE_LIMIT_TRUST_PROXY_HEADERS=true
RATE_LIMIT_TRUSTED_PROXY_HOPS=1
```

> [!IMPORTANT]
> Set `NEXT_PUBLIC_APP_URL` before the image is built, because Next.js embeds
> it during the production build. Replace `Redis` in the reference if the
> managed service has a different name.

Configure `searxng-core`:

```text
SEARXNG_SECRET=<generated-random-secret>
SEARXNG_PORT=8080
SEARXNG_BIND_ADDRESS=::
SEARXNG_OUTGOING_PROXY_URLS=<optional-multiline-secret>
SEARXNG_OUTGOING_RETRIES=1
SEARXNG_OUTGOING_EXTRA_PROXY_TIMEOUT=10
```

Add one proxy URL per line to the Railway multiline variable and never commit
proxy credentials. If the variable is empty, SearXNG uses Railway's normal
outbound network.

Only generate a public domain for `adminsearch`. Keep `searxng-core` and Redis
private. Caddy is only used by the self-hosted Compose stack.

<details>
<summary>Static outbound IPs</summary>
<br>

On Railway Pro, enable Static Outbound IPs for `searxng-core` and redeploy.
Railway assigns multiple permanent IPv4 addresses and balances outbound
connections across them:

```bash
railway outbound-network static-ip enable --service searxng-core
railway redeploy --service searxng-core --yes
```

The pool is small and its addresses may be shared with other customers, so it
reduces dependence on one egress IP but cannot guarantee that search engines
won't present CAPTCHAs. Use the outgoing proxy pool when more egress diversity
is required.

</details>

## Privacy

Browser search requests go through AdminSearch, which queries the search
engines itself (and the configured private SearXNG backend for videos, news
and autocomplete). AdminSearch does not require user accounts, tracking profiles,
or client-side analytics.

<br>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="assets/logo/adminsearch-mark-white.svg">
    <img alt="AdminSearch eye" src="assets/logo/adminsearch-mark-black.svg" width="44">
  </picture>
</p>
