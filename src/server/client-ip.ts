import { isIP } from "node:net";

const DEFAULT_RATE_LIMIT_KEY = "anonymous";
const DEFAULT_TRUSTED_PROXY_HOPS = 1;
const MAX_TRUSTED_PROXY_HOPS = 10;
const MAX_FORWARDED_USER_AGENT_LENGTH = 512;

export type RequestHeaders = Pick<Headers, "get">;

function shouldTrustProxyHeaders() {
  return process.env.RATE_LIMIT_TRUST_PROXY_HEADERS === "true";
}

function getTrustedProxyHops() {
  const parsed = Number.parseInt(
    process.env.RATE_LIMIT_TRUSTED_PROXY_HOPS ?? "",
    10,
  );

  if (!Number.isInteger(parsed) || parsed < 1) {
    return DEFAULT_TRUSTED_PROXY_HOPS;
  }

  return Math.min(parsed, MAX_TRUSTED_PROXY_HOPS);
}

/**
 * A header that the platform always sets to the visitor's address itself,
 * for setups where X-Forwarded-For does not have it (Railway's X-Real-IP).
 */
function getClientIpHeader() {
  const name = process.env.RATE_LIMIT_CLIENT_IP_HEADER?.trim();
  return name && /^[\w-]+$/u.test(name) ? name : undefined;
}

function readHeaderList(value: string | null) {
  return (
    value
      ?.split(",")
      .map((part) => part.trim())
      .filter(Boolean) ?? []
  );
}

/**
 * The bare address of a forwarded entry. Some proxies add the client's port,
 * and a dual-stack socket reports IPv4 clients as ::ffff:203.0.113.1.
 */
function parseAddress(entry: string) {
  const address = entry
    .replace(/^\[(.+)\](?::\d+)?$/u, "$1")
    .replace(/^([\d.]+):\d+$/u, "$1")
    .replace(/^::ffff:(?=[\d.]+$)/iu, "");

  return isIP(address) ? address : entry;
}

export function getClientIpFromHeaders(headers: RequestHeaders) {
  if (!shouldTrustProxyHeaders()) {
    return DEFAULT_RATE_LIMIT_KEY;
  }

  const header = getClientIpHeader();
  const named = header && parseAddress(headers.get(header)?.trim() ?? "");

  if (named && isIP(named)) {
    return named;
  }

  const forwardedFor = readHeaderList(headers.get("x-forwarded-for"));

  if (forwardedFor.length) {
    const trustedHopIndex = Math.max(
      forwardedFor.length - getTrustedProxyHops(),
      0,
    );

    return parseAddress(forwardedFor[trustedHopIndex]);
  }

  const realIp = headers.get("x-real-ip")?.trim();
  return realIp ? parseAddress(realIp) : DEFAULT_RATE_LIMIT_KEY;
}

export function getClientIp(request: Request) {
  return getClientIpFromHeaders(request.headers);
}

export function getForwardableClientIp(clientIp: string) {
  return isIP(clientIp) ? clientIp : undefined;
}

export function getForwardableUserAgentFromHeaders(headers: RequestHeaders) {
  const userAgent = headers.get("user-agent")?.trim();

  if (!userAgent) {
    return undefined;
  }

  return userAgent.slice(0, MAX_FORWARDED_USER_AGENT_LENGTH);
}

export function getForwardableUserAgent(request: Request) {
  return getForwardableUserAgentFromHeaders(request.headers);
}
