// Google has the badge of a team in the page itself, or only its address.
// The browser of the reader never asks Google, so /api/badge gets those.

const GOOGLE_BADGES = "https://ssl.gstatic.com/onebox/media/sports/logos/";
const BADGE_ID = /^[\w-]{22}$/u;

/** For example "//ssl.gstatic.com/…/logos/optimized/<id>_48x48.png". */
export function toBadgeAddress(source: string | undefined) {
  const url = source ? URL.parse(source, GOOGLE_BADGES) : null;
  const id = url?.href.startsWith(GOOGLE_BADGES)
    ? /\/([\w-]{22})_\d+x\d+\.png$/u.exec(url.pathname)?.[1]
    : undefined;
  return id && `/api/badge?id=${id}`;
}

export function isBadgeAddress(address: string) {
  return /^\/api\/badge\?id=[\w-]{22}$/u.test(address);
}

/** Where Google has the badge; nothing but an id gets through. */
export function getBadgeSource(id: string | null) {
  return id && BADGE_ID.test(id)
    ? new URL(`optimized/${id}_96x96.png`, GOOGLE_BADGES)
    : undefined;
}
