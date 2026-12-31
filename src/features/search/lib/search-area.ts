import type { SearchArea } from "@/features/search/types";

function wordsOf(text: string) {
  return text
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);
}

/** Whether the search names the place itself: "restaurants zürich". */
export function isAreaInQuery({ name = "" }: SearchArea, query: string) {
  // "Zürich HB, Bahnhofplatz, Zürich" and "Dubai - United Arab Emirates"
  const words = wordsOf(name.split(/,| - /u)[0]);
  const typed = new Set(wordsOf(query));
  return words.length > 0 && words.every((word) => typed.has(word));
}

export function isSearchArea(value: unknown): value is SearchArea {
  const name = (value as SearchArea | null)?.name;
  return (
    typeof value === "object" &&
    value !== null &&
    (name === undefined || typeof name === "string")
  );
}
