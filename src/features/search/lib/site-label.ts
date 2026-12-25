const siteNames = new Map([
  ["chatgpt", "ChatGPT"],
  ["github", "GitHub"],
  ["stackexchange", "Stack Exchange"],
  ["stackoverflow", "Stack Overflow"],
  ["youtube", "YouTube"],
]);

// Labels under which country registries sell names, such as bbc.co.uk.
const secondLevelLabels = new Set([
  "ac",
  "co",
  "com",
  "edu",
  "go",
  "gob",
  "gouv",
  "gov",
  "gv",
  "ne",
  "net",
  "or",
  "org",
]);

// Labels that only have this role in one country: lg.de is a company.
const secondLevelSuffixes = new Set([
  "gc.ca",
  "govt.nz",
  "jus.br",
  "lg.jp",
  "sch.uk",
]);

function toTitleCase(value: string) {
  return value
    .split(/[-_]/u)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(" ");
}

/**
 * A readable name for a site. Only the registered name counts: a subdomain
 * can be called anything, including the name of somebody else's site.
 */
export function getSiteLabel(host: string) {
  const segments = host.toLowerCase().split(".").filter(Boolean);
  const topLevel = segments.at(-1) ?? "";

  // Google runs its own top-level domain, for example about.google.
  if (topLevel === "google") {
    return "Google";
  }

  const hasSecondLevel =
    segments.length > 2 &&
    ((topLevel.length === 2 && secondLevelLabels.has(segments.at(-2) ?? "")) ||
      secondLevelSuffixes.has(segments.slice(-2).join(".")));
  const name = segments.at(hasSecondLevel ? -3 : -2) ?? topLevel;

  // IP addresses have no name, and punycode is only readable in browsers'
  // address bars.
  if (!name || /^\d+$/u.test(topLevel) || /^(?:\[|xn--)/u.test(name)) {
    return host;
  }

  return siteNames.get(name) ?? toTitleCase(name);
}
