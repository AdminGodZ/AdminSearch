/** Public provider IDs are also used in settings, cursors and the CLI. */
export const ENGINE_IDS = [
  "duckduckgo",
  "brave",
  "startpage",
  "mojeek",
  "bing",
] as const;

export type EngineId = (typeof ENGINE_IDS)[number];

export function isEngineId(value: string): value is EngineId {
  return ENGINE_IDS.some((id) => id === value);
}
