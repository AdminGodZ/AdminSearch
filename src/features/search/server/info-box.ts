import type {
  EngineInfoBox,
  EngineInfoBoxPage,
} from "../../../server/engines/types.ts";
import type { InfoBox, InfoBoxPage } from "../types.ts";
import { createLink } from "./open-link.ts";

/** What the browser gets to see of an engine's info box: none or one. */
export function shareInfoBox(
  box: EngineInfoBox | undefined,
  cleanTracking: boolean,
): InfoBox[] {
  if (!box) return [];

  const share = ({ site, result }: EngineInfoBoxPage): InfoBoxPage => ({
    site,
    ...(result ? createLink(result, cleanTracking) : {}),
  });

  return [
    {
      ...box,
      source: box.source && share(box.source),
      profiles: box.profiles.map(share),
    },
  ];
}
