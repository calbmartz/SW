/**
 * Related-news lookup via the GDELT 2.0 DOC API — a free, keyless,
 * CORS-enabled index of worldwide online news. We query for coverage of the
 * event's region around the time it happened. Small quakes usually have no
 * coverage; that's expected and handled gracefully.
 *
 * GDELT asks for ≤ 1 request / 5s, so results are cached per event id and a
 * lightweight client-side throttle surfaces a friendly retry message.
 */

import type { Quake } from "./usgs";

export interface NewsArticle {
  url: string;
  title: string;
  domain: string;
  date: number; // epoch ms
  image?: string;
}

export class RateLimitError extends Error {
  constructor() {
    super("rate-limited");
    this.name = "RateLimitError";
  }
}

const cache = new Map<string, NewsArticle[]>();

// GDELT asks for ≤ 1 request / 5s; throttle network calls to honor that and
// avoid the CORS-less error responses it returns when throttled.
let lastNetworkCall = 0;
const MIN_GAP_MS = 5500;

/** Turn "152 km N of Caluula, Somalia" into a searchable region phrase. */
function regionQuery(place: string): string {
  const after = place.split(/\bof\b/i).pop() ?? place;
  return after.replace(/[^\p{L}\p{N},\s-]/gu, "").trim() || place;
}

/** UTC YYYYMMDDHHMMSS for GDELT's datetime params. */
function gdeltStamp(ms: number): string {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}` +
    `${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`
  );
}

function parseSeen(s: string): number {
  const m = s.match(/(\d{4})(\d{2})(\d{2})T?(\d{2})(\d{2})(\d{2})/);
  if (!m) return Date.now();
  return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
}

interface GdeltArticle {
  url: string;
  title: string;
  domain: string;
  seendate: string;
  socialimage?: string;
}

export async function fetchEventNews(q: Quake, signal?: AbortSignal): Promise<NewsArticle[]> {
  if (cache.has(q.id)) return cache.get(q.id)!;

  // Throttle: if we'd be hitting GDELT too soon, back off rather than spamming.
  const now = Date.now();
  if (now - lastNetworkCall < MIN_GAP_MS) throw new RateLimitError();
  lastNetworkCall = now;

  const query = `earthquake ${regionQuery(q.place)}`;
  const start = gdeltStamp(q.time - 12 * 3600 * 1000);
  const end = gdeltStamp(Date.now());
  const url =
    "https://api.gdeltproject.org/api/v2/doc/doc?" +
    `query=${encodeURIComponent(query)}` +
    "&mode=ArtList&maxrecords=6&format=json&sort=DateDesc" +
    `&startdatetime=${start}&enddatetime=${end}`;

  const res = await fetch(url, { signal });
  const text = await res.text();

  let data: { articles?: GdeltArticle[] };
  try {
    data = JSON.parse(text);
  } catch {
    if (/limit requests/i.test(text)) throw new RateLimitError();
    return []; // empty / non-JSON → treat as no coverage
  }

  const articles: NewsArticle[] = (data.articles ?? [])
    .filter((a) => a.url && a.title)
    .map((a) => ({
      url: a.url,
      title: a.title,
      domain: a.domain,
      date: parseSeen(a.seendate),
      image: a.socialimage || undefined,
    }));

  cache.set(q.id, articles);
  return articles;
}
