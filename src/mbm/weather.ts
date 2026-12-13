// The weather right now where you are, for home's sky (HomeWeather) and greeting. From Open-Meteo
// (free, no key; its terms ask for a credit, shown under the sky). null: couldn't get it just now.

export type Precip = { type: "drizzle" | "rain" | "sleet" | "snow" | "grains" | "hail"; amount: 1 | 2 | 3 };
export type Sky = {
  clouds: number; // how many drift by (0: none)
  grey: number; // 0 white … 1 storm grey
  precip: Precip[];
  thunder: boolean;
  fog: boolean;
  windy: boolean; // (sustained 18 mph or more, or gusts of 28: clouds hurry, gusts streak by, rain slants)
};
export type Icon = "sun" | "moon" | "sun-cloud" | "moon-cloud" | "cloud" | "fog" | "drizzle" | "rain" | "sleet" | "snow" | "hail" | "storm";
export type Weather = { temp: number; label: string; sky: Sky; icon: Icon };

// Its little picture (HomeGreeting): by kind, the sun or moon for clear skies by day or night.
function iconFor(code: number, day: boolean): Icon {
  if (code <= 1) return day ? "sun" : "moon";
  if (code === 2) return day ? "sun-cloud" : "moon-cloud";
  if (code === 3) return "cloud";
  if (code === 45 || code === 48) return "fog";
  if (code >= 51 && code <= 55) return "drizzle";
  if (code === 56 || code === 57 || code === 66 || code === 67) return "sleet";
  if ((code >= 61 && code <= 65) || (code >= 80 && code <= 82)) return "rain";
  if ((code >= 71 && code <= 77) || code === 85 || code === 86) return "snow";
  if (code === 96 || code === 99) return "hail";
  if (code === 95) return "storm";
  return "cloud";
}

const sky = (clouds: number, grey: number, precip: Precip[] = [], more: Partial<Sky> = {}): Sky => ({ clouds, grey, precip, thunder: false, fog: false, windy: false, ...more });

// Every WMO weather code Open-Meteo gives: what it's called, and what the sky shows.
const CODES: Record<number, [string, Sky]> = {
  0: ["Clear", sky(0, 0)],
  1: ["Mostly clear", sky(1, 0)],
  2: ["Partly cloudy", sky(3, 0.1)],
  3: ["Overcast", sky(6, 0.55)],
  45: ["Fog", sky(0, 0, [], { fog: true })],
  48: ["Freezing fog", sky(0, 0, [], { fog: true })],
  51: ["Light drizzle", sky(4, 0.35, [{ type: "drizzle", amount: 1 }])],
  53: ["Drizzle", sky(4, 0.4, [{ type: "drizzle", amount: 2 }])],
  55: ["Heavy drizzle", sky(5, 0.45, [{ type: "drizzle", amount: 3 }])],
  56: ["Light freezing drizzle", sky(4, 0.45, [{ type: "sleet", amount: 1 }])],
  57: ["Freezing drizzle", sky(5, 0.5, [{ type: "sleet", amount: 2 }])],
  61: ["Light rain", sky(4, 0.4, [{ type: "rain", amount: 1 }])],
  63: ["Rain", sky(5, 0.5, [{ type: "rain", amount: 2 }])],
  65: ["Heavy rain", sky(6, 0.6, [{ type: "rain", amount: 3 }])],
  66: ["Light freezing rain", sky(5, 0.5, [{ type: "sleet", amount: 2 }])],
  67: ["Freezing rain", sky(6, 0.55, [{ type: "sleet", amount: 3 }])],
  71: ["Light snow", sky(4, 0.3, [{ type: "snow", amount: 1 }])],
  73: ["Snow", sky(5, 0.35, [{ type: "snow", amount: 2 }])],
  75: ["Heavy snow", sky(6, 0.4, [{ type: "snow", amount: 3 }])],
  77: ["Snow grains", sky(4, 0.35, [{ type: "grains", amount: 2 }])],
  80: ["Light showers", sky(3, 0.35, [{ type: "rain", amount: 1 }])],
  81: ["Showers", sky(4, 0.45, [{ type: "rain", amount: 2 }])],
  82: ["Heavy showers", sky(5, 0.6, [{ type: "rain", amount: 3 }])],
  85: ["Snow showers", sky(3, 0.3, [{ type: "snow", amount: 1 }])],
  86: ["Heavy snow showers", sky(5, 0.4, [{ type: "snow", amount: 3 }])],
  95: ["Thunderstorm", sky(6, 0.75, [{ type: "rain", amount: 2 }], { thunder: true })],
  96: ["Thunderstorm with hail", sky(6, 0.75, [{ type: "rain", amount: 2 }, { type: "hail", amount: 1 }], { thunder: true })],
  99: ["Thunderstorm with heavy hail", sky(6, 0.8, [{ type: "rain", amount: 2 }, { type: "hail", amount: 2 }], { thunder: true })],
};

export async function weatherAt(lat: number, lng: number): Promise<Weather | null> {
  try {
    // (Rounded: a few hundred metres is plenty for the weather, and says less about where you are.)
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lng.toFixed(2)}&current=temperature_2m,weather_code,is_day,wind_speed_10m,wind_gusts_10m&temperature_unit=fahrenheit&wind_speed_unit=mph`;
    const res = await fetch(url, { signal: AbortSignal.timeout(2500), cache: "no-store" });
    if (!res.ok) return null;
    const body = (await res.json()) as { current?: { temperature_2m?: number; weather_code?: number; is_day?: number; wind_speed_10m?: number; wind_gusts_10m?: number } };
    const temp = body.current?.temperature_2m;
    const code = body.current?.weather_code;
    if (typeof temp !== "number" || typeof code !== "number") return null;
    const [label, s] = CODES[code] ?? [null, sky(0, 0)];
    if (!label) return null;
    const windy = (body.current?.wind_speed_10m ?? 0) >= 18 || (body.current?.wind_gusts_10m ?? 0) >= 28;
    return { temp: Math.round(temp), label: windy ? `${label}, windy` : label, sky: { ...s, windy }, icon: iconFor(code, body.current?.is_day !== 0) };
  } catch {
    return null;
  }
}
