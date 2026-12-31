/** One kind of files that this app gets from another service for a reader. */
export type FileSource = {
  /** On which host, if it is not one of the usual ones. */
  host?: RegExp;
  /** Where the service keeps such files there. */
  path: string;
  /** Finds the name of a file in the rest of its address. */
  name: RegExp;
  /** What a name may consist of. */
  valid: RegExp;
  /** Where the file with this name is. */
  locate: (name: string) => string;
};

/**
 * Changes addresses of files into ones of `route` on this app and back, for
 * example into "/api/picture?service=watch%2Fhulu_40x40". Only the name of a file is in
 * them, so the route can get nothing but such files.
 */
export function createFileAddresses(
  route: string,
  sources: Record<string, FileSource>,
  usualHost: RegExp,
) {
  function toAddress(source: string | undefined) {
    const url = source ? URL.parse(source, "https://ssl.gstatic.com/") : null;
    if (!url) return undefined;

    for (const [kind, file] of Object.entries(sources)) {
      const { host = usualHost, name, path } = file;
      if (!host.test(url.hostname) || !url.pathname.startsWith(path)) continue;
      const rest = url.pathname.slice(path.length) + url.search;
      const found = name.exec(rest)?.[1];
      if (found) return `${route}?${kind}=${encodeURIComponent(found)}`;
    }

    return undefined;
  }

  function getSource(params: URLSearchParams) {
    const [entry, ...others] = params;
    if (!entry || others.length) return undefined;

    const [kind, name] = entry;
    const source = Object.hasOwn(sources, kind) ? sources[kind] : undefined;
    return source?.valid.test(name) ? new URL(source.locate(name)) : undefined;
  }

  function isAddress(address: string) {
    const start = `${route}?`;
    return (
      address.startsWith(start) &&
      getSource(new URLSearchParams(address.slice(start.length))) !== undefined
    );
  }

  return { getSource, isAddress, toAddress };
}
