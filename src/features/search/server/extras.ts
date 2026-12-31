import type {
  EngineExtras,
  EngineInfoBox,
  EngineInfoBoxPage,
} from "../../../server/engines/types.ts";
import type { InfoBox, InfoBoxPage, SearchExtras } from "../types.ts";
import { createLink } from "./open-link.ts";

/** What the browser gets to see of what an engine shows besides results. */
export function shareExtras(
  extras: EngineExtras | undefined,
  cleanTracking: boolean,
): SearchExtras {
  return {
    cards: extras?.cards ?? [],
    infoboxes: extras?.infoBox
      ? [shareInfoBox(extras.infoBox, cleanTracking)]
      : [],
  };
}

function shareInfoBox(box: EngineInfoBox, cleanTracking: boolean): InfoBox {
  const share = ({ site, result }: EngineInfoBoxPage): InfoBoxPage => ({
    site,
    ...(result ? createLink(result, cleanTracking) : {}),
  });

  return {
    ...box,
    source: box.source && share(box.source),
    profiles: box.profiles.map(share),
  };
}
