// Google has the badge of a team, the logo of a streaming service or a
// preview picture in the page itself, or only its address. The browser of the
// reader never asks Google, so /api/picture gets those.

type Source = {
  /** On which host, if it is not one of the usual ones. */
  host?: RegExp;
  /** Where Google keeps such pictures there. */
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
    name: /^\?q=tbn(?::|%3A)([\w-]{20,200})(?:&|$)/u,
    valid: /^[\w-]{20,200}$/u,
    locate: (id) => `https://encrypted-tbn0.gstatic.com/images?q=tbn:${id}`,
  },
  /** Something that a shop sells. */
  product: {
    path: "/shopping",
    name: /^\?q=tbn(?::|%3A)([\w-]{20,200})(?:&|$)/u,
    valid: /^[\w-]{20,200}$/u,
    locate: (id) => `https://encrypted-tbn0.gstatic.com/shopping?q=tbn:${id}`,
  },
  licensed: {
    path: "/licensed-image",
    name: /^\?q=tbn(?::|%3A)([\w-]{20,120})(?:&|$)/u,
    valid: /^[\w-]{20,120}$/u,
    locate: (id) =>
      `https://encrypted-tbn0.gstatic.com/licensed-image?q=tbn:${id}&s=19`,
  },
  /** Somebody's photo of a place, for example "grass-cs/AB…cd=w114-h114-n". */
  photo: {
    host: /^lh\d\.googleusercontent\.com$/u,
    path: "/",
    name: /^([a-z\d-]{1,16}\/[\w-]{20,400}=[a-z\d-]{2,40})$/u,
    valid: /^[a-z\d-]{1,16}\/[\w-]{20,400}=[a-z\d-]{2,40}$/u,
    locate: (name) => `https://lh3.googleusercontent.com/${name}`,
  },
  /** A map with places on it. */
  map: {
    host: /^www\.google\.com$/u,
    path: "/maps/vt/data=",
    name: /^([\w-]{100,6000})$/u,
    valid: /^[\w-]{100,6000}$/u,
    locate: (id) => `https://www.google.com/maps/vt/data=${id}`,
  },
};

const HOST = /^(?:ssl|www|encrypted-tbn\d)\.gstatic\.com$/u;

/**
 * The address on this app for a picture of Google, for example
 * "https://www.gstatic.com/kpui/watch/hulu_40x40.png".
 */
export function toPictureAddress(source: string | undefined) {
  const url = source ? URL.parse(source, "https://ssl.gstatic.com/") : null;
  if (!url) return undefined;

  for (const [kind, { host = HOST, name, path }] of Object.entries(SOURCES)) {
    if (!host.test(url.hostname) || !url.pathname.startsWith(path)) continue;
    const found = name.exec(url.pathname.slice(path.length) + url.search)?.[1];
    if (found) return `/api/picture?${kind}=${encodeURIComponent(found)}`;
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
