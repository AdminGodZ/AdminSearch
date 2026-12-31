type UnitRow = [
  id: string,
  /** How many of the first unit it is. */
  factor: number,
  symbol: string,
  english: string,
  german: string,
  /** Other names in a search, separated by "|". Their plurals work as well. */
  aliases?: string,
];

const DEGREE = Math.PI / 180;
const MILE = 1609.344;
const POUND = 0.45359237;
const US_GALLON = 3.785411784;
const UK_GALLON = 4.54609;

/** The most common unit comes first, but the factors are up to one of them. */
const ROWS = {
  length: [
    ["cm", 0.01, "cm", "Centimeter", "Zentimeter", "centimetre"],
    ["m", 1, "m", "Meter", "Meter", "metre|mtr"],
    ["km", 1000, "km", "Kilometer", "Kilometer", "kilometre|kms"],
    ["mm", 0.001, "mm", "Millimeter", "Millimeter", "millimetre"],
    ["um", 1e-6, "µm", "Micrometer", "Mikrometer", "micrometre|micron|μm"],
    ["nm", 1e-9, "nm", "Nanometer", "Nanometer", "nanometre"],
    ["in", 0.0254, "in", "Inch", "Zoll", 'inches|"|″'],
    ["ft", 0.3048, "ft", "Foot", "Fuß", "feet|fuss|'|′"],
    ["yd", 0.9144, "yd", "Yard", "Yard", "yds"],
    ["mi", MILE, "mi", "Mile", "Meile", "meilen"],
    ["nmi", 1852, "nmi", "Nautical mile", "Seemeile", "sm|seemeilen"],
    [
      "ly",
      9.4607304725808e15,
      "ly",
      "Light-year",
      "Lichtjahr",
      "light year|lightyear|lichtjahre",
    ],
    [
      "au",
      149597870700,
      "au",
      "Astronomical unit",
      "Astronomische Einheit",
      "ae",
    ],
  ],
  mass: [
    ["kg", 1, "kg", "Kilogram", "Kilogramm", "kilo|kgs|kilogramme"],
    ["g", 0.001, "g", "Gram", "Gramm", "gr|gramme"],
    ["mg", 1e-6, "mg", "Milligram", "Milligramm"],
    ["ug", 1e-9, "µg", "Microgram", "Mikrogramm", "mcg|μg"],
    ["t", 1000, "t", "Metric ton", "Tonne", "ton|tonne|tonnen"],
    ["lb", POUND, "lb", "Pound", "Pfund", "lbs"],
    ["oz", POUND / 16, "oz", "Ounce", "Unze", "ozs|unzen"],
    ["st", POUND * 14, "st", "Stone", "Stone"],
    ["ust", POUND * 2000, "US t", "US ton", "US-Tonne", "short ton"],
    ["ct", 0.0002, "ct", "Carat", "Karat"],
  ],
  temperature: [
    [
      "c",
      1,
      "°C",
      "Celsius",
      "Celsius",
      "c|degrees celsius|degree celsius|grad celsius|grad|degrees|degree|degrees c|centigrade",
    ],
    [
      "f",
      5 / 9,
      "°F",
      "Fahrenheit",
      "Fahrenheit",
      "f|degrees fahrenheit|degree fahrenheit|grad fahrenheit|degrees|degree|grad|degrees f",
    ],
    ["k", 1, "K", "Kelvin", "Kelvin"],
  ],
  volume: [
    ["l", 1, "l", "Liter", "Liter", "litre|ltr"],
    ["ml", 0.001, "ml", "Milliliter", "Milliliter", "millilitre|mls"],
    ["cl", 0.01, "cl", "Centiliter", "Zentiliter", "centilitre"],
    ["dl", 0.1, "dl", "Deciliter", "Deziliter", "decilitre"],
    [
      "m3",
      1000,
      "m³",
      "Cubic meter",
      "Kubikmeter",
      "cubic metre|cubic meters|qbm",
    ],
    [
      "cm3",
      0.001,
      "cm³",
      "Cubic centimeter",
      "Kubikzentimeter",
      "cc|ccm|cubic centimetre",
    ],
    [
      "gal",
      US_GALLON,
      "gal",
      "US gallon",
      "US-Gallone",
      "gallon|gallone|gallonen",
    ],
    ["qt", US_GALLON / 4, "qt", "US quart", "US-Quart", "quart"],
    ["pt", US_GALLON / 8, "pt", "US pint", "US-Pint", "pint"],
    ["cup", US_GALLON / 16, "cup", "US cup", "US-Tasse", "cup|tasse|tassen"],
    [
      "floz",
      US_GALLON / 128,
      "fl oz",
      "US fluid ounce",
      "US-Flüssigunze",
      "fluid ounce|oz|ounce",
    ],
    [
      "tbsp",
      US_GALLON / 256,
      "tbsp",
      "US tablespoon",
      "US-Esslöffel",
      "tablespoon|esslöffel|el",
    ],
    [
      "tsp",
      US_GALLON / 768,
      "tsp",
      "US teaspoon",
      "US-Teelöffel",
      "teaspoon|teelöffel|tl",
    ],
    [
      "ukgal",
      UK_GALLON,
      "imp gal",
      "Imperial gallon",
      "Britische Gallone",
      "uk gallon",
    ],
    [
      "ukpt",
      UK_GALLON / 8,
      "imp pt",
      "Imperial pint",
      "Britisches Pint",
      "uk pint",
    ],
  ],
  area: [
    ["m2", 1, "m²", "Square meter", "Quadratmeter", "square metre|sqm|qm|sq m"],
    [
      "km2",
      1e6,
      "km²",
      "Square kilometer",
      "Quadratkilometer",
      "square kilometre|sq km|qkm",
    ],
    [
      "cm2",
      0.0001,
      "cm²",
      "Square centimeter",
      "Quadratzentimeter",
      "square centimetre|sq cm|qcm",
    ],
    ["ha", 10000, "ha", "Hectare", "Hektar", "hektare"],
    ["ac", 4046.8564224, "ac", "Acre", "Acre"],
    [
      "ft2",
      0.09290304,
      "ft²",
      "Square foot",
      "Quadratfuß",
      "square feet|sqft|sq ft|sf",
    ],
    [
      "in2",
      0.00064516,
      "in²",
      "Square inch",
      "Quadratzoll",
      "square inches|sq in",
    ],
    ["yd2", 0.83612736, "yd²", "Square yard", "Quadratyard", "sq yd"],
    [
      "mi2",
      MILE * MILE,
      "mi²",
      "Square mile",
      "Quadratmeile",
      "sq mi|quadratmeilen",
    ],
  ],
  speed: [
    [
      "kmh",
      1 / 3.6,
      "km/h",
      "Kilometer per hour",
      "Kilometer pro Stunde",
      "kph|kmph|km h|kilometers per hour|kilometres per hour|stundenkilometer",
    ],
    [
      "mph",
      MILE / 3600,
      "mph",
      "Mile per hour",
      "Meile pro Stunde",
      "miles per hour|mi/h|meilen pro stunde",
    ],
    [
      "ms",
      1,
      "m/s",
      "Meter per second",
      "Meter pro Sekunde",
      "mps|meters per second|metres per second",
    ],
    ["kn", 1852 / 3600, "kn", "Knot", "Knoten", "kt|kts"],
    [
      "fts",
      0.3048,
      "ft/s",
      "Foot per second",
      "Fuß pro Sekunde",
      "fps|feet per second",
    ],
    [
      "mach",
      340.294,
      "Mach",
      "Mach (at sea level)",
      "Mach (auf Meereshöhe)",
      "mach",
    ],
  ],
  time: [
    ["min", 60, "min", "Minute", "Minute", "mins|minuten"],
    ["s", 1, "s", "Second", "Sekunde", "sec|secs|sek|sekunden"],
    ["ms", 0.001, "ms", "Millisecond", "Millisekunde", "msec|millisekunden"],
    ["us", 1e-6, "µs", "Microsecond", "Mikrosekunde", "μs|mikrosekunden"],
    ["ns", 1e-9, "ns", "Nanosecond", "Nanosekunde", "nanosekunden"],
    ["h", 3600, "h", "Hour", "Stunde", "hr|hrs|std|stunden"],
    ["d", 86400, "d", "Day", "Tag", "tage|tagen"],
    ["wk", 604800, "wk", "Week", "Woche", "wochen"],
    ["mo", 2629746, "mo", "Month", "Monat", "monate|monaten"],
    ["y", 31556952, "y", "Year", "Jahr", "yr|yrs|jahre|jahren"],
  ],
  data: [
    ["mb", 1e6, "MB", "Megabyte", "Megabyte"],
    ["b", 1, "B", "Byte", "Byte"],
    ["kb", 1e3, "kB", "Kilobyte", "Kilobyte"],
    ["gb", 1e9, "GB", "Gigabyte", "Gigabyte", "gig"],
    ["tb", 1e12, "TB", "Terabyte", "Terabyte"],
    ["pb", 1e15, "PB", "Petabyte", "Petabyte"],
    ["kib", 2 ** 10, "KiB", "Kibibyte", "Kibibyte"],
    ["mib", 2 ** 20, "MiB", "Mebibyte", "Mebibyte"],
    ["gib", 2 ** 30, "GiB", "Gibibyte", "Gibibyte"],
    ["tib", 2 ** 40, "TiB", "Tebibyte", "Tebibyte"],
    ["bit", 1 / 8, "bit", "Bit", "Bit"],
    ["kbit", 125, "kbit", "Kilobit", "Kilobit"],
    ["mbit", 125e3, "Mbit", "Megabit", "Megabit"],
    ["gbit", 125e6, "Gbit", "Gigabit", "Gigabit"],
  ],
  rate: [
    [
      "mbits",
      1e6,
      "Mbit/s",
      "Megabit per second",
      "Megabit pro Sekunde",
      "mbps|mbit/s",
    ],
    [
      "kbits",
      1e3,
      "kbit/s",
      "Kilobit per second",
      "Kilobit pro Sekunde",
      "kbps",
    ],
    [
      "gbits",
      1e9,
      "Gbit/s",
      "Gigabit per second",
      "Gigabit pro Sekunde",
      "gbps",
    ],
    ["kbs", 8e3, "kB/s", "Kilobyte per second", "Kilobyte pro Sekunde"],
    ["mbs", 8e6, "MB/s", "Megabyte per second", "Megabyte pro Sekunde"],
    ["gbs", 8e9, "GB/s", "Gigabyte per second", "Gigabyte pro Sekunde"],
  ],
  energy: [
    ["kj", 1e3, "kJ", "Kilojoule", "Kilojoule"],
    ["j", 1, "J", "Joule", "Joule"],
    [
      "kcal",
      4184,
      "kcal",
      "Kilocalorie",
      "Kilokalorie",
      "calorie|kalorie|kalorien|cal|kilokalorien",
    ],
    ["cal", 4.184, "cal", "Gram calorie", "Grammkalorie", "small calorie"],
    ["wh", 3600, "Wh", "Watt hour", "Wattstunde", "wattstunden"],
    ["kwh", 3.6e6, "kWh", "Kilowatt hour", "Kilowattstunde", "kilowattstunden"],
    [
      "ev",
      1.602176634e-19,
      "eV",
      "Electronvolt",
      "Elektronenvolt",
      "electron volt",
    ],
    [
      "btu",
      1055.05585262,
      "BTU",
      "British thermal unit",
      "Britische Wärmeeinheit",
    ],
  ],
  power: [
    ["kw", 1e3, "kW", "Kilowatt", "Kilowatt"],
    ["w", 1, "W", "Watt", "Watt"],
    ["mw", 1e6, "MW", "Megawatt", "Megawatt"],
    ["ps", 735.49875, "PS", "Metric horsepower", "PS", "ps|pferdestärken"],
    [
      "hp",
      745.69987158227,
      "hp",
      "Horsepower",
      "Britische Pferdestärke",
      "bhp",
    ],
  ],
  pressure: [
    ["bar", 1e5, "bar", "Bar", "Bar"],
    ["hpa", 100, "hPa", "Hectopascal", "Hektopascal", "mbar|millibar"],
    ["pa", 1, "Pa", "Pascal", "Pascal"],
    ["kpa", 1e3, "kPa", "Kilopascal", "Kilopascal"],
    ["mpa", 1e6, "MPa", "Megapascal", "Megapascal"],
    [
      "psi",
      6894.757293168,
      "psi",
      "Pound per square inch",
      "Pfund pro Quadratzoll",
      "pounds per square inch",
    ],
    [
      "atm",
      101325,
      "atm",
      "Standard atmosphere",
      "Physikalische Atmosphäre",
      "atmosphere|atmosphäre|atmosphären",
    ],
    [
      "mmhg",
      133.322387415,
      "mmHg",
      "Millimeter of mercury",
      "Millimeter Quecksilbersäule",
      "torr",
    ],
  ],
  angle: [
    ["deg", DEGREE, "°", "Degree", "Grad"],
    ["rad", 1, "rad", "Radian", "Radiant", "radiant"],
    ["gon", Math.PI / 200, "gon", "Gradian", "Gon", "gradian"],
    [
      "turn",
      2 * Math.PI,
      "turn",
      "Turn",
      "Umdrehung",
      "revolution|umdrehungen",
    ],
    [
      "arcmin",
      DEGREE / 60,
      "′",
      "Minute of arc",
      "Winkelminute",
      "arcminute|winkelminuten",
    ],
    [
      "arcsec",
      DEGREE / 3600,
      "″",
      "Second of arc",
      "Winkelsekunde",
      "arcsecond|winkelsekunden",
    ],
  ],
  frequency: [
    ["hz", 1, "Hz", "Hertz", "Hertz"],
    ["khz", 1e3, "kHz", "Kilohertz", "Kilohertz"],
    ["mhz", 1e6, "MHz", "Megahertz", "Megahertz"],
    ["ghz", 1e9, "GHz", "Gigahertz", "Gigahertz"],
  ],
  /** In kilometers per liter. A negative factor means the other way around. */
  fuel: [
    [
      "l100",
      -100,
      "l/100 km",
      "Liter per 100 kilometers",
      "Liter pro 100 Kilometer",
      "l/100km|l per 100km|liter auf 100 km|l/100",
    ],
    ["kml", 1, "km/l", "Kilometer per liter", "Kilometer pro Liter"],
    [
      "mpg",
      MILE / 1000 / US_GALLON,
      "mpg",
      "Mile per US gallon",
      "Meile pro US-Gallone",
      "miles per gallon",
    ],
    [
      "ukmpg",
      MILE / 1000 / UK_GALLON,
      "mpg (imp)",
      "Mile per imperial gallon",
      "Meile pro britische Gallone",
      "uk mpg|mpg uk",
    ],
  ],
} satisfies Record<string, UnitRow[]>;

export type Quantity = keyof typeof ROWS;
export const QUANTITIES = Object.keys(ROWS) as Quantity[];

export type Unit = {
  id: string;
  symbol: string;
  /** In English and in German. */
  names: Record<"en" | "de", string>;
};

/** What 0 of a unit is in the first one of its kind. */
const ZEROS: Record<string, number> = { f: -160 / 9, k: -273.15 };

const units = new Map(
  QUANTITIES.map((quantity) => [quantity, ROWS[quantity] as UnitRow[]]),
);

function rowOf(quantity: Quantity, id: string) {
  return units.get(quantity)?.find(([known]) => known === id);
}

export function unitsOf(quantity: Quantity): Unit[] {
  return (units.get(quantity) ?? []).map(([id, , symbol, en, de]) => ({
    id,
    symbol,
    names: { en, de },
  }));
}

export type Conversion = { quantity: Quantity; from: string; to: string };

/** How much an amount of one unit is in another one. */
export function convert(amount: number, { from, quantity, to }: Conversion) {
  const [source, target] = [rowOf(quantity, from), rowOf(quantity, to)];
  if (!source || !target) return Number.NaN;
  if (from === to) return amount;

  const toBase = ([id, factor]: UnitRow, value: number) =>
    factor < 0
      ? -factor / value
      : value * factor + (quantity === "temperature" ? (ZEROS[id] ?? 0) : 0);
  const base = toBase(source, amount);
  const [id, factor] = target;
  return factor < 0
    ? -factor / base
    : (base - (quantity === "temperature" ? (ZEROS[id] ?? 0) : 0)) / factor;
}

/** Every name in lower case, with the units it can mean. */
let namesakes: Map<string, { id: string; quantity: Quantity }[]> | undefined;

function readNames() {
  const names = new Map<string, { id: string; quantity: Quantity }[]>();
  for (const [quantity, rows] of units)
    for (const [id, , symbol, en, de, aliases = ""] of rows)
      for (const name of new Set(
        [symbol, en, de, ...aliases.split("|")]
          .filter(Boolean)
          .map((text) => text.toLowerCase()),
      )) {
        const known = names.get(name) ?? [];
        names.set(name, [...known, { id, quantity }]);
      }
  return names;
}

function unitsNamed(name: string) {
  namesakes ??= readNames();
  const text = name
    .toLowerCase()
    .replace(/²|\^2/gu, "²")
    .replace(/³|\^3/gu, "³")
    .replace(/(?<=m|ft|in)2$/u, "²")
    .replace(/(?<=m|ft|in)3$/u, "³")
    .trim();
  return (
    namesakes.get(text) ??
    // "miles", "Metern", "light-years"
    namesakes.get(text.replace(/(?:es|s|n)$/u, "")) ??
    namesakes.get(text.replace(/s$/u, "")) ??
    []
  );
}

/** The first pair of units with these names that measure the same. */
export function findUnits(from: string, to: string): Conversion | undefined {
  const targets = unitsNamed(to);
  for (const { id, quantity } of unitsNamed(from)) {
    const target = targets.find(
      (other) => other.quantity === quantity && other.id !== id,
    );
    if (target) return { quantity, from: id, to: target.id };
  }
}
