// Reads what Google plays: how a word is spoken, and what animals sound like.

import { toPictureAddress } from "../../features/search/lib/picture-address.ts";
import {
  toAccentAddress,
  toSoundAddress,
} from "../../features/search/lib/sound-address.ts";
import type {
  AnimalsCard,
  Pronunciation,
  PronunciationCard,
  Syllable,
} from "../../features/search/types.ts";
import { placeCard } from "./google-place.ts";
import { createReader, shortText } from "./google-text.ts";
import {
  type Document,
  type Element,
  elementAttr,
  elementText,
  matches,
  queryAll,
  queryOne,
} from "./html.ts";
import { readPicture } from "./page-picture.ts";
import type { EngineCard } from "./types.ts";

/** Can be overridden in config/google.json. */
const DEFAULTS = {
  cardSpoken:
    '#plugins-knowledge-verticals-language-pronunciation__onebox_content, [data-bkt="pronunciation_onebox"]',
  cardSpokenWord: '[data-attrid="PronunciationHeader"] [role="heading"]',
  /** Around the word alone if the heading says the language too. */
  cardSpokenWordOnly: ".JZxgu",
  cardSpokenLanguage: ".LRag2b",
  cardSpokenNote: ".i8LUid",
  cardSpokenPicture:
    '[data-attrid="PronunciationHeader"]:has([role="heading"]) img',
  cardSpokenSound: "audio",
  cardSpokenAccent: "[data-country][data-language]",
  cardSpokenAccentChosen: '[aria-checked="true"]',
  cardSyllable: "[data-syllable-duration]",
  cardSyllableStressed: ".BBwThe",
  cardAnimal: "[data-mid]:has(audio)",
  /** The name of the class that the name of an animal has. */
  cardAnimalName: "b3CYFf",
};

const MAX_WORD = 60;
const MAX_SYLLABLES = 20;
const MAX_ANIMALS = 80;

type Selectors = typeof DEFAULTS;

/** Where a sound is: the element itself or one in it says it. */
function readSource(audio: Element | null) {
  return (
    elementAttr(audio, "src") ??
    elementAttr(audio && queryOne(audio, "source"), "src")
  );
}

function readSyllables(card: Element, selectors: Selectors): Syllable[] {
  let end = 0;
  const syllables = queryAll(card, selectors.cardSyllable)
    .slice(0, MAX_SYLLABLES)
    .flatMap((part) => {
      const start = end;
      end += Number(part.attribs["data-syllable-duration"]);
      // The silence before the word and after it has no text.
      const text = shortText(elementText(part), MAX_WORD);
      return text
        ? [
            {
              text,
              start: Math.round(start),
              end: Math.round(end),
              ...(matches(part, selectors.cardSyllableStressed)
                ? { isStressed: true }
                : {}),
            },
          ]
        : [];
    });
  return Number.isFinite(end) ? syllables : [];
}

export function readGooglePronunciation(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): PronunciationCard | undefined {
  const selectors = { ...DEFAULTS, ...extra };
  const card = queryOne(document, selectors.cardSpoken);
  const source = readSource(card && queryOne(card, selectors.cardSpokenSound));
  const sound = toSoundAddress(source);
  if (!card || !source || !sound) return undefined;

  const read = createReader(card);
  const word =
    read(`${selectors.cardSpokenWord} ${selectors.cardSpokenWordOnly}`) ??
    read(selectors.cardSpokenWord);
  if (!word) return undefined;

  const syllables = readSyllables(card, selectors);
  const ways = queryAll(card, selectors.cardSpokenAccent).flatMap(
    (accent): Pronunciation[] => {
      const label = shortText(elementText(accent));
      // The page has the recording of one country. The others are next to it.
      const isChosen = matches(accent, selectors.cardSpokenAccentChosen);
      const own = isChosen
        ? sound
        : toAccentAddress(source, elementAttr(accent, "data-country") ?? "");
      return label && own
        ? [{ label, sound: own, syllables: isChosen ? syllables : [] }]
        : [];
    },
  );

  return {
    kind: "pronunciation",
    word,
    note: read(selectors.cardSpokenNote),
    picture: readPicture(html, queryOne(card, selectors.cardSpokenPicture)),
    ways: ways.length
      ? ways
      : [{ label: read(selectors.cardSpokenLanguage), sound, syllables }],
  };
}

/**
 * The first animals are in the page, and all of them in its scripts, where
 * each character of the markup may be written in another way.
 */
export function readGoogleAnimals(
  document: Document,
  html: string,
  extra: Record<string, string> = {},
): EngineCard | undefined {
  const selectors = { ...DEFAULTS, ...extra };
  const first = queryOne(document, selectors.cardAnimal);
  if (!first || !toSoundAddress(readSource(queryOne(first, "audio")))) {
    return undefined;
  }

  const animal = new RegExp(
    `(//www\\.google\\.com/[\\w/-]+)\\.png(?:(?!\\.png).){0,600}?${selectors.cardAnimalName}\\\\*"(?:>|\\\\+x3e)([^<>\\\\"]{1,60})(?:<|\\\\+x3c)`,
    "gsu",
  );
  const items = new Map<string, AnimalsCard["items"][number]>();

  for (const [, file, text] of html.matchAll(animal)) {
    const name = shortText(text);
    const sound = toSoundAddress(`${file}.mp3`);
    if (name && sound && !items.has(sound) && items.size < MAX_ANIMALS) {
      const picture = toPictureAddress(`${file}.png`);
      items.set(sound, { name, picture, sound });
    }
  }

  return items.size
    ? {
        kind: "animals",
        items: [...items.values()],
        ...placeCard(document, first, extra),
      }
    : undefined;
}
