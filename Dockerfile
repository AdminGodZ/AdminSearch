FROM node:26-alpine AS deps
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci

FROM node:26-alpine AS builder
WORKDIR /app

ARG NEXT_PUBLIC_APP_URL=http://localhost:3000

ENV NODE_ENV=production
ENV NEXT_PUBLIC_APP_URL=${NEXT_PUBLIC_APP_URL}

COPY --from=deps /app/node_modules ./node_modules
COPY . .

RUN npm run build

# The program behind requests that only a current browser gets an answer to
# (src/server/engines/safari.ts). It is static and needs nothing else.
FROM node:26-alpine AS curl

ARG CURL_IMPERSONATE_VERSION=2.5.0

RUN set -eu; \
  arch="$(apk --print-arch)"; \
  case "$arch" in \
    x86_64) sum=9f748c7faa175d816832de63b3a4628156ee7e9c493b0c44885e84e9119b82de ;; \
    aarch64) sum=2e1be4b03c337506cc433f80423642bf9f3394eb60cdede8decafada47829f92 ;; \
    *) echo "no curl-impersonate for $arch" >&2; exit 1 ;; \
  esac; \
  release="v${CURL_IMPERSONATE_VERSION}"; \
  wget -q -O /tmp/curl.tar.gz "https://github.com/lexiforest/curl-impersonate/releases/download/${release}/curl-impersonate-${release}.${arch}-linux-musl.tar.gz"; \
  echo "${sum}  /tmp/curl.tar.gz" | sha256sum -c -; \
  mkdir /curl; \
  tar -xzf /tmp/curl.tar.gz -C /curl; \
  rm /curl/curl_*; \
  chown -R root:root /curl; \
  /curl/curl-impersonate --version

FROM node:26-alpine AS runner
WORKDIR /app

# Chromium on a virtual display for the engines' real-browser lane
# (src/server/engines/browser.ts); tini reaps the browser's child processes.
# The socket directory lets Xvfb run as the unprivileged node user.
RUN apk add --no-cache chromium xvfb ttf-freefont tini \
  && mkdir -p /tmp/.X11-unix \
  && chmod 1777 /tmp/.X11-unix

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME=0.0.0.0
ENV ENGINE_BROWSER_PATH=/usr/bin/chromium
ENV ENGINE_BROWSER_XVFB=/usr/bin/Xvfb
# Containers do not offer the user namespaces Chromium's sandbox needs. The
# lane only ever opens the search engine's own pages.
ENV ENGINE_BROWSER_NO_SANDBOX=1
ENV ENGINE_CURL_PATH=/opt/curl-impersonate/curl-impersonate

COPY --from=curl /curl /opt/curl-impersonate
COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static

EXPOSE 3000

USER node

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.js"]
