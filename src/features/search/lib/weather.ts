import type { UnitSystem } from "@/features/settings/lib/preferences";
import type { WeatherMoment } from "../types.ts";

/** What a picture of the weather is made of. */
export type Sky = {
  light?: "sun" | "moon";
  cloud?: "small" | "large";
  falls?: "drizzle" | "rain" | "snow" | "mix";
  hasLightning?: true;
  hasFog?: true;
  hasWind?: true;
};

/** Reads a name such as "scattered_snow_showers_night". */
export function describeSky(name: string | undefined): Sky | undefined {
  if (!name) return undefined;

  const light = name.includes("night") ? "moon" : "sun";
  const falls = /wintry|mix|sleet|hail|icy/u.test(name)
    ? "mix"
    : /snow|flurr|blizzard/u.test(name)
      ? "snow"
      : /drizzle/u.test(name)
        ? "drizzle"
        : /rain|shower|storm|hurricane/u.test(name)
          ? "rain"
          : undefined;

  if (/^(?:clear|sunny|very_hot)/u.test(name)) return { light };
  if (/^(?:mostly_(?:clear|sunny)|partly)/u.test(name)) {
    return { light, cloud: "small" };
  }
  if (/haze|fog|mist|dust|smoke/u.test(name)) return { hasFog: true };
  if (/^windy|tornado/u.test(name)) return { hasWind: true };
  if (!falls && !name.includes("cloudy")) return undefined;

  return {
    // The sky opens up from time to time.
    ...(/^(?:mostly_cloudy|scattered|isolated)/u.test(name) ? { light } : {}),
    cloud: "large",
    ...(falls ? { falls } : {}),
    ...(name.includes("thunder") ? { hasLightning: true } : {}),
  };
}

export function formatTemperature(
  value: Pick<WeatherMoment, "c" | "f">,
  units: UnitSystem,
) {
  return `${units === "metric" ? value.c : value.f}°`.replace("-", "−");
}

export function formatWind({ kmh, mph }: WeatherMoment, units: UnitSystem) {
  return units === "metric" ? `${kmh} km/h` : `${mph} mph`;
}
