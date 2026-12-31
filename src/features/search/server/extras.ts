import type {
  EngineExtras,
  EngineSitePage,
} from "../../../server/engines/types.ts";
import { mapCardPages, mapInfoBoxPages } from "../lib/site-pages.ts";
import type { SearchExtras, SitePage } from "../types.ts";
import { createLink } from "./open-link.ts";

/** What the browser gets to see of what an engine shows besides results. */
export function shareExtras(
  extras: EngineExtras | undefined,
  cleanTracking: boolean,
): SearchExtras {
  const share = ({ site, result }: EngineSitePage): SitePage => {
    if (!result) return { site };
    const { openUrl, url } = createLink(result, cleanTracking);
    // The engine may only name the site.
    return { site, ...(result.url ? { url } : {}), openUrl };
  };

  return {
    area: extras?.area,
    cards: extras?.cards.map((card) => mapCardPages(card, share)) ?? [],
    infoboxes: extras?.infoBox ? [mapInfoBoxPages(extras.infoBox, share)] : [],
  };
}
