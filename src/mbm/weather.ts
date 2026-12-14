// The weather right now where you are, for home's sky (HomeWeather). null: couldn't get it.
//
// In the US, from what the nearest National Weather Service station actually saw (api.weather.gov:
// free, no key): its latest report, if it's from the last two hours. Elsewhere, or if that can't be
// had, Open-Meteo (free, no key; its terms ask for a credit, shown under the sky). Open-Meteo's
// "weather code" isn't an observation: it's worked out from a weather model's forecast cloud cover,
// so it can say Clear under a mostly cloudy sky (Dec 13).

export type Precip = { type: "drizzle" | "rain" | "sleet" | "snow" | "grains" | "hail"; amount: 1 | 2 | 3 };
export type Sky = {
  clouds: number; // how many drift by (0: none)
  grey: number; // 0 white … 1 storm grey
  precip: Precip[];
  thunder: boolean;
  fog: boolean;
  windy: boolean; // (sustained 18 mph or more, or gusts of 28: clouds hurry, gusts streak by, rain slants)
};
export type Weather = { temp: number; label: string; sky: Sky };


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
  return (await observed(lat, lng).catch(() => null)) ?? (await modelled(lat, lng));
}

// ---- The National Weather Service: the nearest station's latest report (US only) ----
const NWS = { headers: { "User-Agent": "MinuteByMinute (https://minutexminute.com)", Accept: "application/geo+json" } };
const stations = new Map<string, string>(); // (rounded spot → nearest station's id, while the server's up)

async function nws<T>(url: string, ms: number): Promise<T | null> {
  const res = await fetch(url, { ...NWS, signal: AbortSignal.timeout(ms), cache: "no-store" });
  return res.ok ? ((await res.json()) as T) : null;
}

async function observed(lat: number, lng: number): Promise<Weather | null> {
  const spot = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  let station = stations.get(spot);
  if (!station) {
    const point = await nws<{ properties?: { observationStations?: string } }>(`https://api.weather.gov/points/${spot}`, 2000);
    const list = point?.properties?.observationStations;
    if (!list) return null; // (outside the US)
    const near = await nws<{ features?: { properties?: { stationIdentifier?: string } }[] }>(list, 2000);
    station = near?.features?.[0]?.properties?.stationIdentifier;
    if (!station) return null;
    stations.set(spot, station);
  }
  type Value = { value: number | null } | undefined;
  const ob = await nws<{
    properties?: { timestamp?: string; textDescription?: string; temperature?: Value; windSpeed?: Value; windGust?: Value; cloudLayers?: { amount?: string }[] };
  }>(`https://api.weather.gov/stations/${station}/observations/latest`, 2000);
  const o = ob?.properties;
  if (!o?.timestamp || Date.now() - +new Date(o.timestamp) > 2 * 3600_000) return null; // (too old)
  const c = o.temperature?.value;
  const text = (o.textDescription ?? "").trim();
  if (typeof c !== "number" || !text) return null;
  const s = fromReport(text, o.cloudLayers ?? []);
  // (km/h → mph)
  const windy = (o.windSpeed?.value ?? 0) * 0.621 >= 18 || (o.windGust?.value ?? 0) * 0.621 >= 28;
  return { temp: Math.round((c * 9) / 5 + 32), label: windy ? `${text}, windy` : text, sky: { ...s, windy } };
}

// What a station's report means for the sky: what's falling from its words ("Light Rain", "Snow
// and Fog/Mist", "Thunderstorms and Rain"…); how cloudy from its cloud layers (the most covered
// one: FEW, SCT, BKN, OVC), or else its words ("Mostly Cloudy").
function fromReport(text: string, layers: { amount?: string }[]): Sky {
  const t = text.toLowerCase();
  const amount = (t.includes("heavy") ? 3 : t.includes("light") ? 1 : 2) as 1 | 2 | 3;
  const precip: Precip[] = [];
  if (/freezing|sleet|ice pellets/.test(t)) precip.push({ type: "sleet", amount });
  else if (/snow grains/.test(t)) precip.push({ type: "grains", amount });
  else if (/snow/.test(t)) precip.push({ type: "snow", amount });
  if (/hail/.test(t)) precip.push({ type: "hail", amount: 1 });
  if (!/freezing/.test(t) && /drizzle/.test(t)) precip.push({ type: "drizzle", amount });
  else if (!/freezing/.test(t) && /rain|shower/.test(t)) precip.push({ type: "rain", amount });
  const thunder = /thunder|t-storm|tstorm/.test(t);
  const fog = /fog|mist|haze|smoke/.test(t);
  const cover = Math.max(-1, ...layers.map((l) => ["CLR", "SKC", "FEW", "SCT", "BKN", "OVC", "VV"].indexOf(l.amount ?? "")));
  let clouds: number;
  if (cover >= 0) clouds = [0, 0, 1, 3, 5, 6, 6][cover];
  else if (/overcast|^cloudy/.test(t)) clouds = 6;
  else if (/mostly cloudy/.test(t)) clouds = 5;
  else if (/partly/.test(t)) clouds = 3;
  else if (/mostly clear|mostly sunny|fair/.test(t)) clouds = 1;
  else clouds = 0;
  if (precip.length || thunder) clouds = Math.max(clouds, thunder ? 6 : 4); // (it's falling from somewhere)
  const grey = thunder ? 0.75 : precip.length ? 0.5 : clouds >= 6 ? 0.55 : clouds >= 5 ? 0.3 : 0.1;
  return sky(clouds, grey, precip, { thunder, fog });
}

// ---- Open-Meteo: a weather model's idea of now (anywhere) ----
async function modelled(lat: number, lng: number): Promise<Weather | null> {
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
    return { temp: Math.round(temp), label: windy ? `${label}, windy` : label, sky: { ...s, windy } };
  } catch {
    return null;
  }
}
