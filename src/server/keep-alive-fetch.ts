// For small requests that a visitor waits for. Node's own fetch closes a
// connection after four quiet seconds, and opening the next one takes longer
// than the answer itself.

import { Agent, fetch } from "undici";

/** Google leaves an unused connection open for at least this long. */
const KEEP_ALIVE_MS = 200_000;

const agent = new Agent({
  allowH2: true,
  keepAliveTimeout: KEEP_ALIVE_MS,
  keepAliveMaxTimeout: KEEP_ALIVE_MS,
});

type KeepAliveInit = {
  headers?: Record<string, string>;
  method?: "GET" | "HEAD";
  signal?: AbortSignal;
};

/** Without cookies, and redirects are left to the caller. */
export function keepAliveFetch(url: URL, init: KeepAliveInit) {
  return fetch(url, {
    ...init,
    credentials: "omit",
    dispatcher: agent,
    redirect: "manual",
    referrerPolicy: "no-referrer",
  }) as Promise<unknown> as Promise<Response>;
}
