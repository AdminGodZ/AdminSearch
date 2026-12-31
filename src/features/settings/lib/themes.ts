export const appearanceModes = ["light", "dark", "system"] as const;
export type AppearanceMode = (typeof appearanceModes)[number];

export const DEFAULT_APPEARANCE_MODE: AppearanceMode = "light";

export function isAppearanceMode(value: string): value is AppearanceMode {
  return appearanceModes.some((mode) => mode === value);
}
