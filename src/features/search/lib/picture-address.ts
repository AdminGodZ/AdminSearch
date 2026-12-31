// Google has the badge of a team, the logo of a streaming service or a
// preview picture in the page itself, or only its address. The browser of the
// reader never asks Google, so /api/picture gets those.

type Source = {
  /** Where Google keeps such pictures, on any of its picture hosts. */
  path: string;
  /** Finds the name of a picture in the rest of its address. */
  name: RegExp;
  /** What a name may consist of. */
  valid: RegExp;
  /** Where the picture with this name is. */
  locate: (name: string) => string;
};

const SOURCES: Record<string, Source> = {
  badge: {
    path: "/onebox/media/sports/logos/",
    name: /^(?:\w+\/)?([\w-]{22})_\d+x\d+\.png$/u,
    valid: /^[\w-]{22}$/u,
    locate: (id) =>
      `https://ssl.gstatic.com/onebox/media/sports/logos/optimized/${id}_96x96.png`,
  },
  service: {
    path: "/kpui/watch/",
    name: /^([a-z\d_]{1,40})_40x40\.png$/u,
    valid: /^[a-z\d_]{1,40}$/u,
    locate: (name) => `https://ssl.gstatic.com/kpui/watch/${name}_40x40.png`,
  },
  preview: {
    path: "/images",
    name: /^\?q=tbn(?::|%3A)([\w-]{20,120})(?:&|$)/u,
    valid: /^[\w-]{20,120}$/u,
    locate: (id) => `https://encrypted-tbn0.gstatic.com/images?q=tbn:${id}`,
  },
  licensed: {
    path: "/licensed-image",
    name: /^\?q=tbn(?::|%3A)([\w-]{20,120})(?:&|$)/u,
    valid: /^[\w-]{20,120}$/u,
    locate: (id) =>
      `https://encrypted-tbn0.gstatic.com/licensed-image?q=tbn:${id}&s=19`,
  },
};

const HOST = /^(?:ssl|www|encrypted-tbn\d)\.gstatic\.com$/u;

/**
 * The address on this app for a picture of Google, for example
 * "https://www.gstatic.com/kpui/watch/hulu_40x40.png".
 */
export function toPictureAddress(source: string | undefined) {
  const url = source ? URL.parse(source, "https://ssl.gstatic.com/") : null;
  if (!url || !HOST.test(url.hostname)) return undefined;

  for (const [kind, { name, path }] of Object.entries(SOURCES)) {
    if (!url.pathname.startsWith(path)) continue;
    const found = name.exec(url.pathname.slice(path.length) + url.search)?.[1];
    if (found) return `/api/picture?${kind}=${found}`;
  }

  return undefined;
}

/** Where Google has the picture; nothing but a valid name gets through. */
export function getPictureSource(params: URLSearchParams) {
  const [entry, ...others] = params;
  if (!entry || others.length) return undefined;

  const [kind, name] = entry;
  const source = Object.hasOwn(SOURCES, kind) ? SOURCES[kind] : undefined;
  return source?.valid.test(name) ? new URL(source.locate(name)) : undefined;
}

export function isPictureAddress(address: string) {
  const [path, query] = address.split("?");
  return (
    path === "/api/picture" &&
    getPictureSource(new URLSearchParams(query)) !== undefined
  );
}
