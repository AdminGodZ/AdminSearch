# Hosting AdminSearch

The [Docker Compose setup](../README.md#run-with-docker) starts AdminSearch,
Valkey and Caddy. Before building, set `NEXT_PUBLIC_APP_URL` in `.env` to
the public origin. If you change it later, rebuild the image.

```sh
docker compose config --services
docker compose up -d --build
docker compose ps
```

Only Caddy publishes a port, on `127.0.0.1:80` by default. Keep that binding
for a reverse proxy on the same host. Set `PUBLIC_BIND_ADDRESS=0.0.0.0` only
if other machines should reach the port. Terminate TLS at the public proxy
or configure [Caddy](../docker/caddy/Caddyfile) for your domain.

Rate limits and the `ip` command use the client address from
`X-Forwarded-For`. Caddy always adds the address that connected to it, so
clients cannot fake theirs. Set `RATE_LIMIT_TRUSTED_PROXY_HOPS` to the number
of proxies in front of the app:

| Setup                             | Value         |
| --------------------------------- | ------------- |
| Clients connect to Caddy          | `1` (default) |
| Another reverse proxy, then Caddy | `2`           |

The outer proxy must connect from a private address and set or extend
`X-Forwarded-For`, and clients must not be able to reach Caddy around it.
With the value `1` behind another proxy, all visitors share one rate limit.

## Railway

Deploy the [Dockerfile](../Dockerfile) from the repository root. Set
`NEXT_PUBLIC_APP_URL` before the build, `RATE_LIMIT_REDIS_URL` to the private
Redis connection URL and `RATE_LIMIT_TRUST_PROXY_HEADERS=true`. Without the
last one, which only Compose turns on by default, all visitors share one rate
limit. Only the app needs a public domain.

After deploying, search for `ip`. If the answer is not your own public address,
visitors share rate limits. This happens with a CDN such as Cloudflare in
front, because `X-Forwarded-For` then only lists proxies. Set
`RATE_LIMIT_CLIENT_IP_HEADER=x-real-ip` to use the address Railway found
instead. Only name a header that visitors cannot set themselves.

Turn on **Enable Outbound IPv6** in the service's network settings, or run
`railway outbound-network ipv6 enable` and apply the staged change. It is off
by default, and the app then uses an IPv4 address that many other apps share.
From such an address, Bing may refuse to answer and Google quietly gives poor
results from the second search on. Startpage and DuckDuckGo have no IPv6
addresses, so nothing changes for them.

Set `RESULT_LINK_SECRET` to a long random value, for example from
`openssl rand -hex 32`. It signs the links described under
[Google](#google). Without it, links on an open results page stop working when
the app restarts, which includes waking up from sleep.

Use `/api/health` for health checks. It lists the configured providers and
tabs without querying them. Sleeping instances lose in-memory caches, so the
first search after a restart can take longer.

## Shared state

Compose connects to Valkey on its private network. If you run multiple
replicas, connect them all to the same Redis or Valkey instance.
It holds rate limits and pagination state.

| Setting                         | Default                                       |
| ------------------------------- | --------------------------------------------- |
| `SEARCH_RATE_LIMIT_MAX`         | 30 searches per client per minute             |
| `AUTOCOMPLETE_RATE_LIMIT_MAX`   | 600 suggestion requests per client per minute |
| `SEARCH_CONTINUATION_REDIS_URL` | Uses `RATE_LIMIT_REDIS_URL`                   |
| `SEARCH_CONTINUATION_TTL_MS`    | 300000 (5 minutes)                            |

See [`.env.example`](../.env.example) for the time windows, memory limits and
port settings. The optional rate-limit integration test clears the Redis
script cache. Point `RATE_LIMIT_TEST_REDIS_URL` at a disposable instance.

## Search providers

The Docker image includes Chromium and Xvfb for Google and for DuckDuckGo
images, videos and news. Chromium starts on demand, uses about 500 MB and exits
after ten idle minutes. Set `ENGINE_BROWSER_IDLE_MS` to change that interval.
Without `ENGINE_BROWSER_PATH`, Google is left out and the app asks DuckDuckGo
with HTTP requests, which it may decline.

### Google

Google only answers a real browser. Its terms don't allow automated searches.
If it shows a CAPTCHA, the app pauses Google for a while and does not try to
solve it. Every search needs the browser, which stops after ten quiet minutes.
It starts again when somebody opens the home page or types a search, also in the
address bar if it [has suggestions](search.md#in-the-address-bar), and that first
search waits up to three seconds for Google. A search that comes from elsewhere
finds no browser and doesn't wait: Google's results then come with the next page.

Google hides the addresses of its results behind its own links. The app finds
about half of them by comparing the results with those of other engines and with
the pages that Google's images are from. The rest link to `/api/open` on your
server, which looks up the address when somebody opens the result. Google limits
how many links it opens at once, so the app then searches Brave for the page, and
if that fails, the visitor waits a few seconds.

Above the results of many searches, Google shows an answer by its AI, Gemini.
The app shows it too, as plain text with its sources. Google often starts to
write it only once the page is open. The results don't wait for that: the page
in the browser stays open for up to 15 seconds longer, and the answer appears
while it is written. This needs no further search on Google. Behind a reverse
proxy, don't buffer or compress `/api/answer`, or the answer arrives in one go.
Each visitor can turn it off in **Settings → Results**.

For many people, places, companies and films, Google also shows a box with a
description, facts and a picture. For a place it also has the opening hours, how
busy it usually is and what a ticket or a night costs. The app reads it from the
same page, so the visitor's browser does not ask Google or anybody else for it.

The same page can have a finished answer: the weather, a price, a currency, the
time, a date, a translation, the result of a calculation, the matches and tables
of a sport, episodes, cinema times, the dates of a tour or a list of restaurants.
The app draws these itself from what is on the page, also without any request to
Google by the visitor's browser. Where the page only has the address of a small
picture, such as a team's badge, the logo of a streaming service, a portrait or
the photo or map of a place, the server gets it from Google, and keeps it for a
day. The hosts are `ssl.gstatic.com`, `www.gstatic.com`,
`encrypted-tbn0.gstatic.com`, `lh3.googleusercontent.com` and `www.google.com`.

News, posts, images, videos, short videos, recipes, products, tours and job offers
come from that page as well, and so does what stands with a result: a rating, a price, a
picture or a few links. The small pictures reach the visitor through the server
like the others. Nothing is loaded from YouTube, Instagram or any other site
until somebody opens one: a video on its page, an image at its full size in a
preview.

Between the results are the questions that others ask about the subject. Google
writes an answer to them only when somebody opens one, so that is another search on
Google, for the question itself.

For the weather, "pharmacy" or "restaurants near me", Google has to know where the
visitor is. All it sees is the server, and it is often wrong about where that is.
Everybody can set their own place in the settings or above the results of such a
search: a town, a postcode or a part of a city. It is kept in the browser's cookie
and goes to Google with each web search, and to no other engine. Links to a map
open OpenStreetMap.

The browser reaches Google over IPv6 whenever the server can. Docker's default
network has no IPv6. That is fine on a home connection. To a hosting provider's
shared IPv4 address, Google often sends results that match only one word of the
search. The app drops most of these answers, so Google then rarely helps.

### Bing and DuckDuckGo

Bing gives real results only to connections that look like a current browser.
DuckDuckGo answers many others with an image puzzle when they come from a data
center. The image includes [curl-impersonate](https://github.com/lexiforest/curl-impersonate)
for both. Outside Docker, point `ENGINE_CURL_PATH` at its program; without it,
Bing mostly returns pages that the app rejects.

Bing needs outgoing UDP on port 443 (HTTP/3) and also goes by the address: a
home connection is reliable, while data center addresses can be refused for a
while, whatever the app does. On Railway, [outbound IPv6](#railway) helped.
If a home connection is refused too, update curl-impersonate in the
`Dockerfile` and set `ENGINE_CURL_PROFILE` to a newer browser (the default is
`safari270`).

DuckDuckGo still refuses some searches from a data center, mostly ones with
quotation marks or operators such as `site:`. The app then asks DuckDuckGo's
second page, and leaves the engine alone for a minute if that refuses too.

### Selectors

To override web result selectors, copy the relevant [provider JSON](../src/server/engines/config)
into a mounted directory. Set `ENGINE_SELECTORS_DIR` to its path inside the
container. Invalid edits leave the last working configuration in memory.
