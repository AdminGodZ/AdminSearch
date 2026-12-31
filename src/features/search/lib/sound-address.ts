// Google plays how a word is spoken and what an animal sounds like from files
// of its own. The browser of the reader never asks Google, so /api/sound gets
// them.

import { createFileAddresses, type FileSource } from "./file-address.ts";

const ANIMALS = "/logos/fnbx/animal_sounds/";
const SPOKEN = "/dictionary/static/pronunciation/";
const WORDS = "/dictionary/static/sounds/";

/** Letters outside of English are written as "%C3%A9". */
const LETTER = "(?:[a-z\\d_'-]|%[C-F][\\dA-F]|%[89AB][\\dA-F]|%27)";
/** For example "2024-04-19/audio/qu/quinoa_en_us_1". */
const SPOKEN_NAME = `\\d{4}-\\d\\d-\\d\\d/audio/${LETTER}{1,12}/${LETTER}{1,200}`;
/** For example "20250617/ubiquitous--_us_2". */
const WORD_NAME = `\\d{8}/${LETTER}{1,200}`;

const SOURCES: Record<string, FileSource> = {
  animal: {
    host: /^www\.google\.com$/u,
    path: ANIMALS,
    name: /^([a-z\d-]{1,40})\.mp3$/u,
    valid: /^[a-z\d-]{1,40}$/u,
    locate: (name) => `https://www.google.com${ANIMALS}${name}.mp3`,
  },
  /** A word in the accent of one country. */
  spoken: {
    path: SPOKEN,
    name: new RegExp(`^(${SPOKEN_NAME})\\.mp3$`, "u"),
    valid: new RegExp(`^${SPOKEN_NAME}$`, "u"),
    locate: (name) => `https://ssl.gstatic.com${SPOKEN}${name}.mp3`,
  },
  /** A word of the dictionary. */
  word: {
    path: WORDS,
    name: new RegExp(`^(${WORD_NAME})\\.mp3$`, "u"),
    valid: new RegExp(`^${WORD_NAME}$`, "u"),
    locate: (name) => `https://ssl.gstatic.com${WORDS}${name}.mp3`,
  },
};

const sounds = createFileAddresses(
  "/api/sound",
  SOURCES,
  /^(?:ssl|www)\.gstatic\.com$/u,
);

/**
 * The address on this app for a sound of Google, for example
 * "//www.google.com/logos/fnbx/animal_sounds/frog.mp3".
 */
export const toSoundAddress = sounds.toAddress;
/** Where Google has the sound; nothing but a valid name gets through. */
export const getSoundSource = sounds.getSource;
export const isSoundAddress = sounds.isAddress;

/** The same word spoken in another country, for example "gb". */
export function toAccentAddress(source: string, country: string) {
  return toSoundAddress(
    source.replace(
      /_([a-z]{2})_[a-z]{2}_(\d+)\.mp3$/u,
      `_$1_${country}_$2.mp3`,
    ),
  );
}
