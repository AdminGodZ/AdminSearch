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

COPY --from=builder --chown=node:node /app/public ./public
COPY --from=builder --chown=node:node /app/.next/standalone ./
COPY --from=builder --chown=node:node /app/.next/static ./.next/static

EXPOSE 3000

USER node

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.js"]
