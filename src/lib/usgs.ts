/**
 * USGS Earthquake data layer.
 *
 * The USGS publishes real-time GeoJSON feeds (CORS-enabled, no API key) that
 * are the de-facto global backbone for seismic monitoring. Docs:
 * https://earthquake.usgs.gov/earthquakes/feed/v1.0/geojson.php
 *
 * NOTE ON SCOPE: this powers *detection + monitoring*. Earthquakes here have
 * already happened. Deterministic prediction is not scientifically possible;
 * the forecasting (ETAS/Omori) and ML layers added in later phases produce
 * *probabilities*, never certainties.
 */

export type FeedWindow = "hour" | "day" | "week" | "month";
export type FeedMagnitude = "all" | "1.0" | "2.5" | "4.5" | "significant";

export interface Quake {
  id: string;
  magnitude: number | null;
  place: string;
  time: number; // epoch ms
  updated: number;
  url: string;
  felt: number | null; // # of "did you feel it" reports
  tsunami: boolean;
  significance: number; // USGS "sig" 0-1000+
  type: string; // earthquake | quarry blast | ...
  lng: number;
  lat: number;
  depth: number; // km
}

interface UsgsFeature {
  id: string;
  properties: {
    mag: number | null;
    place: string | null;
    time: number;
    updated: number;
    url: string;
    felt: number | null;
    tsunami: number;
    sig: number;
    type: string;
  };
  geometry: { coordinates: [number, number, number] };
}

interface UsgsFeed {
  features: UsgsFeature[];
  metadata: { generated: number; count: number; title: string };
}

const BASE = "https://earthquake.usgs.gov/earthquakes/feed/v1.0/summary";

/** Build the canonical feed URL for a magnitude/window combo. */
export function feedUrl(mag: FeedMagnitude, window: FeedWindow): string {
  const magPart =
    mag === "all" ? "all" : mag === "significant" ? "significant" : mag;
  return `${BASE}/${magPart}_${window}.geojson`;
}

function normalize(f: UsgsFeature): Quake {
  const [lng, lat, depth] = f.geometry.coordinates;
  return {
    id: f.id,
    magnitude: f.properties.mag,
    place: f.properties.place ?? "Unknown region",
    time: f.properties.time,
    updated: f.properties.updated,
    url: f.properties.url,
    felt: f.properties.felt,
    tsunami: f.properties.tsunami === 1,
    significance: f.properties.sig,
    type: f.properties.type,
    lng,
    lat,
    depth,
  };
}

export interface FeedResult {
  quakes: Quake[];
  generated: number;
  title: string;
}

export async function fetchQuakes(
  mag: FeedMagnitude,
  window: FeedWindow,
  signal?: AbortSignal,
): Promise<FeedResult> {
  const res = await fetch(feedUrl(mag, window), { signal });
  if (!res.ok) throw new Error(`USGS feed error ${res.status}`);
  const data = (await res.json()) as UsgsFeed;
  const quakes = data.features
    .map(normalize)
    .filter((q) => q.magnitude !== null)
    .sort((a, b) => b.time - a.time);
  return { quakes, generated: data.metadata.generated, title: data.metadata.title };
}
