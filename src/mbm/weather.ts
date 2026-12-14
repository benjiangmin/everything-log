// The weather right now where you are, for home's sky (HomeWeather). null: couldn't get it.
//
// From what the nearest National Weather Service station actually saw (api.weather.gov: free, no
// key): its latest report, if it's from the last two hours. US only: elsewhere, no weather. (Before,
// Open-Meteo: its "weather code" isn't an observation but worked out from a model's forecast cloud
// cover, so it said Clear under a mostly cloudy sky, Dec 13; and its terms ask for a credit.)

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

// (Kept for 10 minutes per spot while the server's up: the home page is drawn again each time the
// phone sends something, and each time it asked weather.gov two or three things again. Stations
// report about hourly anyway.)
const recent = new Map<string, { at: number; w: Weather | null }>();
export async function weatherAt(lat: number, lng: number): Promise<Weather | null> {
  const spot = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  const kept = recent.get(spot);
  if (kept && Date.now() - kept.at < (kept.w ? 10 : 2) * 60_000) return kept.w;
  const w = await observed(lat, lng).catch((e: Error) => miss(`lookup failed: ${e?.name ?? ""} ${e?.message ?? e}`));
  recent.set(spot, { at: Date.now(), w });
  return w;
}

// ---- The National Weather Service: the nearest station's latest report (US only) ----
const NWS = { headers: { "User-Agent": "MinuteByMinute (https://minutexminute.com)", Accept: "application/geo+json" } };
// (Rounded spot → its nearest few stations' ids, and its hourly forecast's address, while the server's up.)
const places = new Map<string, { stations: string[]; hourly: string | null }>();

async function nws<T>(url: string, ms: number): Promise<T | null> {
  const res = await fetch(url, { ...NWS, signal: AbortSignal.timeout(ms), cache: "no-store" });
  if (!res.ok) console.warn(`[weather] ${res.status} from ${url}`);
  return res.ok ? ((await res.json()) as T) : null;
}

async function observed(lat: number, lng: number): Promise<Weather | null> {
  const spot = `${lat.toFixed(2)},${lng.toFixed(2)}`;
  let place = places.get(spot);
  if (!place) {
    const point = await nws<{ properties?: { observationStations?: string; forecastHourly?: string } }>(`https://api.weather.gov/points/${spot}`, 2500);
    const list = point?.properties?.observationStations;
    if (!list) return miss(`no NWS point for ${spot}`); // (outside the US, or it didn't answer)
    const found = await nws<{ features?: { properties?: { stationIdentifier?: string } }[] }>(list, 2500);
    const ids = (found?.features ?? []).map((f) => f.properties?.stationIdentifier).filter((id): id is string => !!id).slice(0, 3);
    if (!ids.length) return miss(`no stations near ${spot}`);
    place = { stations: ids, hourly: point?.properties?.forecastHourly ?? null };
    places.set(spot, place);
  }
  const near = place.stations;
  // The forecast for this hour, asked alongside (for the clouds the station can't see).
  const forecastP = place.hourly ? thisHour(place.hourly).catch(() => null) : Promise.resolve(null);
  // The nearest station with a fresh report (some report rarely, or leave out what they saw): the
  // next nearest otherwise.
  type Value = { value: number | null } | undefined;
  for (const station of near) {
    const ob = await nws<{
      properties?: { timestamp?: string; textDescription?: string; temperature?: Value; windSpeed?: Value; windGust?: Value; cloudLayers?: { amount?: string }[] | null };
    }>(`https://api.weather.gov/stations/${station}/observations/latest`, 2500).catch((e: Error) => miss(`${station}: ${e?.name ?? ""} ${e?.message ?? e}`));
    const o = ob?.properties;
    if (!o?.timestamp || Date.now() - +new Date(o.timestamp) > 3 * 3600_000) {
      console.warn(`[weather] ${station}: report too old (${o?.timestamp ?? "none"})`);
      continue;
    }
    const text = (o.textDescription ?? "").trim();
    const layers = o.cloudLayers ?? [];
    if (!text && !layers.length) continue; // (it didn't say what it saw)
    let s = fromReport(text, layers);
    // A station's cloud sensor only sees clouds up to 12,000 feet: "Clear" can be under a high
    // cloud deck (Dec 13: "Clear" at the airport, mostly cloudy out). So the cloudier of it and
    // the forecast for this hour. (What's falling: only what the station saw.)
    const forecast = await forecastP;
    if (forecast) {
      const fc = fromReport(forecast, []).clouds;
      if (fc > s.clouds) s = { ...s, clouds: fc, grey: fc >= 6 ? 0.55 : fc >= 5 ? 0.3 : 0.1 };
    }
    const c = o.temperature?.value;
    // (km/h → mph)
    const windy = (o.windSpeed?.value ?? 0) * 0.621 >= 18 || (o.windGust?.value ?? 0) * 0.621 >= 28;
    const label = (forecast && fromReport(forecast, []).clouds > fromReport(text, layers).clouds ? forecast : text) || "Cloudy";
    // (For now: what it went with, in the server's log.)
    console.info(`[weather] ${station} at ${o.timestamp}: "${text}", clouds ${layers.map((l) => l.amount).join(" ") || "none"}; forecast "${forecast ?? "?"}" → ${s.clouds} clouds`);
    return { temp: typeof c === "number" ? Math.round((c * 9) / 5 + 32) : 0, label: windy ? `${label}, windy` : label, sky: { ...s, windy } };
  }
  return miss(`no fresh report from ${near.join(", ")}`);
}

// The hourly forecast's words for now ("Mostly Cloudy", "Chance Light Snow"…).
async function thisHour(url: string): Promise<string | null> {
  const f = await nws<{ properties?: { periods?: { startTime: string; endTime: string; shortForecast?: string }[] } }>(url, 2500);
  const now = Date.now();
  const periods = f?.properties?.periods ?? [];
  const p = periods.find((x) => +new Date(x.startTime) <= now && now < +new Date(x.endTime)) ?? periods[0];
  return p?.shortForecast?.trim() || null;
}

// (Why there's no weather, in the server's log.)
function miss(why: string): null {
  console.warn(`[weather] ${why}`);
  return null;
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
