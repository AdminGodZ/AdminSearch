<p align="center">
  <img src="assets/logo/adminsearch-banner.svg" alt="AdminSearch — self-hosted private search" width="100%">
</p>

<p align="center">
  <img alt="Next.js 16" src="https://img.shields.io/badge/Next.js-16-3a3a3a?style=for-the-badge&labelColor=000000&logo=nextdotjs&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-3a3a3a?style=for-the-badge&labelColor=000000&logo=react&logoColor=white">
  <img alt="TypeScript 7" src="https://img.shields.io/badge/TypeScript-7-3a3a3a?style=for-the-badge&labelColor=000000&logo=typescript&logoColor=white">
  <img alt="Deploy: Docker" src="https://img.shields.io/badge/Deploy-Docker-3a3a3a?style=for-the-badge&labelColor=000000&logo=docker&logoColor=white">
</p>

<p align="center">
  <b>Search like you own the place.</b><br>
  <sub>Self-hosted metasearch built with Next.js, direct search across five providers and no client-side analytics.</sub>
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
docker compose up -d --build
```

That starts AdminSearch, Valkey and Caddy. Open [localhost](http://localhost) with the default port. Set `NEXT_PUBLIC_APP_URL` to your public address before building for production.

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
    <td>DuckDuckGo, Brave, Startpage, Mojeek and Bing for web, images, videos and news. Choose providers independently for each tab.</td>
    <td>AdminSearch makes search requests on the server. No accounts, tracking profiles or client-side analytics.</td>
    <td>English and German localization. Light, dark and system appearance with <a href="THEMES.md">named color themes</a>. Vercel is the default palette.</td>
  </tr>
  <tr>
    <th align="left">Self-hosting</th>
    <th align="left">Rate limiting</th>
    <th align="left">Platforms</th>
  </tr>
  <tr valign="top">
    <td>One Docker Compose stack with AdminSearch, Valkey and Caddy.</td>
    <td>Redis/Valkey-backed limits for search and autocomplete, with shared pagination continuations.</td>
    <td>A standalone Node.js container for Railway or your own server.</td>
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
    <img src="https://cdn.jsdelivr.net/gh/homarr-labs/dashboard-icons/svg/valkey.svg" alt="" width="14" align="center" />&nbsp;Valkey &nbsp;·&nbsp;
    <img src="https://cdn.simpleicons.org/caddy/1F88C0" alt="" width="14" align="center" />&nbsp;Caddy
  </sub>
</p>

## Local development

Use Node.js 26 and npm. A single developer instance works without Redis.

```bash
npm ci
npm run dev
```

Open [localhost:3000](http://localhost:3000). The same provider code runs in
the app and in the CLI. To inspect response times, counts and provider failures
without starting Next.js, run a query directly.

```bash
npm run engines -- "rust ownership"
npm run engines -- "mountain lakes" --images --limit 5
npm run engines -- "sourdough starter" --videos --engines brave,startpage
npm run engines -- "technology" --news --lang en --time week --json
```

## How search works

Each tab has its own adapters, provider selection, request cache and health
state. A search contacts only the enabled providers. The first usable batch
can appear while the rest finish. The final ranking combines provider ranks
and agreement. Results can change order once as the full page arrives.

- **Web** reads result pages and verifies destination URLs. Web selectors
  are in `src/server/engines/config`. Brave can require an extra lookup per
  result, limited to the first five links in parallel.
- **Images** keeps a photo's URL separate from its source page. Multiple
  images in one article are preserved. The grid loads thumbnails first.
  Brave and Mojeek supply a single batch. Other providers support paging
  when they return valid continuations. A known empty first image fragment
  from Bing gets one confirmation on its regular results page.
- **Videos** returns links to individual videos. Mojeek uses its web index
  with a video query and filters out channels, search pages and non-video
  links. Other adapters use provider video results.
- **News** extracts article URLs, publishers, dates and snippets. Relative
  times are approximate. The page can include both current and older articles
  depending on the source.
- **Autocomplete** contacts the provider selected in Settings, independently
  of the search tabs. It shares simultaneous requests and caches suggestions
  for one minute. A refused request does not switch providers. You can turn
  off autocomplete to stop suggestion requests in the browser. Digest
  commands are always excluded from suggestions.
  Search URLs can appear in browser history and hosting logs, so avoid
  entering secrets.
- **Instant answers** cover supported calculations, unit conversions,
  summary statistics, random values, text digests, time zones and caller
  information. Try `sqrt(81)`, `100 cm to m`, `avg 2 4 6`, `random uuid` or
  `time Berlin`. These commands do not fan out to search engines.

A provider can refuse access, return a challenge, change its markup, or have
no matching results. Availability and language, date and safe-search filter
support vary by provider and network. Do not rely on upstream filters as a
content guarantee. A failed provider backs off independently. If no provider
can answer, the page offers a link to that tab's engine settings.

The JSON endpoint `/api/search?q=rust&tab=all` also accepts `images`, `videos`
and `news`. Use `nextPageCursor` with the next `page` number and otherwise
identical parameters. Page numbers above one require a matching cursor.
A missing or expired cursor returns HTTP 410. Restart from page one to
refresh it. During bursts the server spreads remaining capacity across
enabled providers. If local capacity runs out it returns HTTP 503 with
`Retry-After`. Pagination reuses buffered
results and only queries providers that announced another page. A page may
contain fewer results than the requested batch size to avoid waiting for a
second set of network calls. The `Server-Timing` response header includes
provider timings and upstream request counts. `/api/health` reports the
compiled backend and provider list without sending external requests.

## Configuration

| Variable                        | Purpose                                                               |
| ------------------------------- | --------------------------------------------------------------------- |
| `NEXT_PUBLIC_APP_URL`           | Public origin, embedded at build time                                 |
| `ENGINE_SELECTORS_DIR`          | Optional directory with per-provider web selector overrides           |
| `ENGINE_BROWSER_PATH`           | Chromium for the browser lane; set by the image, empty turns it off   |
| `ENGINE_BROWSER_IDLE_MS`        | Idle time before that browser exits, one minute by default            |
| `RATE_LIMIT_REDIS_URL`          | Redis or Valkey URL for shared rate limits and engine state           |
| `SEARCH_CONTINUATION_REDIS_URL` | Optional separate store for cursors, defaults to the rate-limit store |
| `SEARCH_CONTINUATION_TTL_MS`    | Cursor lifetime, five minutes by default                              |
| `SEARCH_RATE_LIMIT_MAX`         | Search requests per client per window, 30 by default                  |
| `AUTOCOMPLETE_RATE_LIMIT_MAX`   | Suggestion requests per client per window, 600 by default             |
| `VALKEY_IMAGE`                  | Valkey image used by Compose                                          |

See [the environment template](.env.example) for time windows, proxy trust,
memory limits and Caddy bindings. Only trust forwarding headers behind a
proxy that replaces client-supplied headers. Set the trusted hop count to
match that proxy chain.

DuckDuckGo's image, video and news feeds only answer a real browser
reliably. The image ships Chromium, Xvfb and a font for them: the app loads
the DuckDuckGo search page in an unmodified Chromium on a virtual display and
reads the feed response the page receives. The browser starts with the first
such search, uses about 320 MB while it runs and exits after the idle time.
It opens DuckDuckGo pages only. Without `ENGINE_BROWSER_PATH` (for example in
local development) these tabs fall back to plain requests, which DuckDuckGo
challenges for images and, from hosting networks, often for videos and news.

For selector overrides, copy the relevant bundled JSON to a mounted
directory and set `ENGINE_SELECTORS_DIR` to its path inside the container.
Malformed changes are rejected and the previous working configuration stays
in memory.

## Self-hosting

```bash
docker compose config --services
docker compose up -d --build
docker compose ps
```

Only Caddy publishes a port. Valkey is private to the Compose network.
Terminate TLS at your public reverse proxy or configure Caddy for your domain.
When upgrading an existing stack, inspect orphan containers before retiring
old services. The app needs no additional search server.

## Railway

Deploy the repository root with the root `Dockerfile`. Set `NEXT_PUBLIC_APP_URL`
before building. Connect a private Redis service by setting
`RATE_LIMIT_REDIS_URL` to its internal connection URL. Set the health check
path to `/api/health`. Only the app needs a public domain. Instances that
sleep lose in-process caches and may take longer to return the first search.
Engine bans and Mojeek's verification cookie are kept in Redis, so a restarted
instance neither knocks on a provider that has banned it nor verifies again.

## Checks

```bash
npm run lint
npm test
npm run build
```

The optional live rate-limit test needs `RATE_LIMIT_TEST_REDIS_URL` pointing
to a disposable Redis or Valkey instance. It clears the script cache, so keep
it isolated from application data.

## Privacy

The app sends searches to enabled providers and typed suggestions to your
chosen autocomplete provider. Anonymous server caches have bounded sizes
and lifetimes. Redis may hold temporary rate-limit keys and pagination state.
Your browser can contact third parties for thumbnails and image previews.
The optional Tor check matches the request address locally against the
[Tor Project's public exit list](https://check.torproject.org/api/bulk).
See the in-app privacy page for browser storage and hosting details.
