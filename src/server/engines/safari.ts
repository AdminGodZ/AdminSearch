// Requests that look like they come from a current Safari.
//
// For Bing they go over HTTP/3. It answers clients it takes for automated
// with a small stand-in page
// whose results have little to do with the search. Live checks on 2026-12-30
// showed what it goes by:
// - The connection. impit's Chrome over HTTP/2 nearly always got the
//   stand-in, over HTTP/3 as soon as the URL held more than the query.
//   Safari 26 always got it, Safari 27 over HTTP/3 almost never (home
//   connection and data center alike, several hundred searches).
// - The address. After some two thousand test searches within an hour from
//   one data center range, all of its addresses got the stand-in, unused ones
//   included, and a real Chrome there got human checks. The home connection
//   kept working throughout.
//
// For DuckDuckGo, which has no HTTP/3, they go over HTTP/2. From the shared
// address of a data center it answers with an image puzzle now and then, and
// that depends on the browser: on 2026-12-31, the same address got results for
// about 2 of 10 searches as Chrome and for 9 of 10 as Safari.
//
// curl-impersonate reproduces Safari's TLS, HTTP/3 and header fingerprint.
// The container image brings its program and sets ENGINE_CURL_PATH; without
// it these requests go through impit like all others. The profile has to be
// a recent browser: when Bing starts to send unrelated pages to a home
// connection too, update the program and the profile (ENGINE_CURL_PROFILE).

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";

import { ResponseTooLargeError } from "../response-body.ts";

const DEFAULT_PROFILE = "safari270";
const MAX_HEADER_BYTES = 64 * 1024;
const HEADER_END = "\r\n\r\n";

type Env = Record<string, string | undefined>;

export type SafariConfig = {
  /** curl-impersonate executable. */
  executable: string;
  /** Browser profile it imitates. */
  profile: string;
};

/** Reads the settings from the environment; undefined when not installed. */
export function safariConfig(env: Env = process.env): SafariConfig | undefined {
  const executable = env.ENGINE_CURL_PATH?.trim();

  return executable && existsSync(executable)
    ? {
        executable,
        profile: env.ENGINE_CURL_PROFILE?.trim() || DEFAULT_PROFILE,
      }
    : undefined;
}

export type SafariRequest = {
  url: string;
  /** Headers that differ from the ones of the profile. */
  headers: Record<string, string>;
  /** Cookie header value. */
  cookies: string;
  /** Makes it a POST request. The content type is one of the headers. */
  body?: string;
  /** Use HTTP/2 instead of HTTP/3. */
  http2?: boolean;
  /**
   * Stop reading once the body contains this text. Bing keeps a page open
   * for seconds after its results, for parts nobody here reads.
   */
  until?: string;
  timeoutMs: number;
  maxBytes: number;
  signal?: AbortSignal;
};

export type SafariResponse = {
  status: number;
  headers: Headers;
  body: Buffer;
};

/** One line of a curl config file. */
function option(name: string, value: string) {
  // A line break would start another option.
  if (/[\0\r\n]/u.test(value)) {
    throw new TypeError(`line break in ${name}`);
  }

  return `${name} = "${value.replace(/["\\]/gu, "\\$&")}"\n`;
}

function parseHeaders(block: string) {
  const [statusLine = "", ...lines] = block.split("\r\n");
  const headers = new Headers();

  for (const line of lines) {
    const colon = line.indexOf(":");

    if (colon > 0) {
      headers.append(line.slice(0, colon), line.slice(colon + 1).trim());
    }
  }

  return {
    status: Number(/^HTTP\/\S+ (\d{3})/u.exec(statusLine)?.[1]),
    headers,
  };
}

/** One GET or POST request. Redirects are returned, not followed. */
export function safariFetch(
  { executable, profile }: SafariConfig,
  request: SafariRequest,
): Promise<SafariResponse> {
  const { signal, until, maxBytes } = request;
  signal?.throwIfAborted();
  // Address, cookies and form travel over the pipe: other processes can read
  // the command line.
  const config = [
    option("url", request.url),
    ...Object.entries(request.headers).map(([name, value]) =>
      option("header", `${name}: ${value}`),
    ),
    ...(request.cookies ? [option("cookie", request.cookies)] : []),
    ...(request.body === undefined ? [] : [option("data-raw", request.body)]),
  ].join("");

  return new Promise((resolve, reject) => {
    const child = spawn(
      executable,
      [
        // First, so that no settings file of the host is read.
        "--disable",
        "--impersonate",
        profile,
        ...(request.http2 ? [] : ["--http3-only"]),
        "--proto",
        "=https",
        "--globoff",
        "--compressed",
        "--include",
        "--no-buffer",
        "--silent",
        "--max-time",
        String(request.timeoutMs / 1_000),
        "--config",
        "-",
      ],
      // None of the app's settings reach the program.
      { stdio: ["pipe", "pipe", "ignore"], env: {} as NodeJS.ProcessEnv },
    );
    let head: Omit<SafariResponse, "body"> | undefined;
    let pending = Buffer.alloc(0);
    const chunks: Buffer[] = [];
    let size = 0;
    // The end of what was read, in case `until` is split between two chunks.
    let tail = "";
    let settled = false;

    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener("abort", abort);
      child.kill("SIGKILL");
      finish();
    };
    const fail = (error: unknown) => settle(() => reject(error));
    const abort = () => fail(signal?.reason);
    const succeed = (response: Omit<SafariResponse, "body">) =>
      settle(() => resolve({ ...response, body: Buffer.concat(chunks, size) }));

    const readBody = (chunk: Buffer) => {
      size += chunk.byteLength;

      if (size > maxBytes) {
        fail(new ResponseTooLargeError(maxBytes));
        return;
      }

      chunks.push(chunk);

      if (until && head) {
        const text = tail + chunk.toString("latin1");

        if (text.includes(until)) {
          succeed(head);
          return;
        }

        tail = text.slice(-until.length);
      }
    };

    signal?.addEventListener("abort", abort, { once: true });
    child.once("error", fail);
    // A program that ends early closes the pipe; its exit code says why.
    child.stdin.on("error", () => undefined).end(config);
    child.stdout.on("data", (chunk: Buffer) => {
      if (settled) return;

      if (head) {
        readBody(chunk);
        return;
      }

      pending = Buffer.concat([pending, chunk]);

      for (;;) {
        const end = pending.indexOf(HEADER_END);

        if (end < 0) {
          if (pending.byteLength > MAX_HEADER_BYTES) {
            fail(new ResponseTooLargeError(MAX_HEADER_BYTES));
          }
          return;
        }

        const parsed = parseHeaders(pending.toString("latin1", 0, end));
        pending = pending.subarray(end + HEADER_END.length);

        // Interim answers such as 103 come before the real one.
        if (!(parsed.status < 200)) {
          head = parsed;
          break;
        }
      }

      if (pending.byteLength > 0) readBody(pending);
    });
    child.once("close", (code) => {
      if (code === 0 && head?.status) {
        succeed(head);
      } else {
        fail(new Error(`curl ended with code ${code}`));
      }
    });
  });
}
