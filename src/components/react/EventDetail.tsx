import { useEffect, useState } from "react";
import type { Quake } from "../../lib/usgs";
import { magBand, magColor } from "../../lib/seismic";
import { fetchEventNews, RateLimitError, type NewsArticle } from "../../lib/news";

interface Props {
  quake: Quake;
  onClose: () => void;
}

/** Live "2d 4h 11m ago" formatter. */
function formatElapsed(fromMs: number): string {
  let s = Math.max(0, Math.floor((Date.now() - fromMs) / 1000));
  const d = Math.floor(s / 86400);
  s -= d * 86400;
  const h = Math.floor(s / 3600);
  s -= h * 3600;
  const m = Math.floor(s / 60);
  s -= m * 60;
  const parts: string[] = [];
  if (d) parts.push(`${d}d`);
  if (h || d) parts.push(`${h}h`);
  parts.push(`${m}m`);
  if (!d) parts.push(`${s}s`);
  return parts.join(" ") + " ago";
}

const clientTz = typeof Intl !== "undefined" ? Intl.DateTimeFormat().resolvedOptions().timeZone : "local";

export default function EventDetail({ quake, onClose }: Props) {
  const [, setTick] = useState(0); // re-render every second for live elapsed
  const [news, setNews] = useState<NewsArticle[]>([]);
  const [newsState, setNewsState] = useState<"loading" | "done" | "error" | "rate">("loading");

  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, []);

  // Fetch related news whenever the selected event settles (debounced so quick
  // fly-throughs / the intro tour don't fire a burst of requests).
  useEffect(() => {
    const ac = new AbortController();
    setNewsState("loading");
    setNews([]);
    const timer = setTimeout(() => {
      fetchEventNews(quake, ac.signal)
        .then((a) => {
          setNews(a);
          setNewsState("done");
        })
        .catch((e) => {
          if ((e as Error).name === "AbortError") return;
          setNewsState(e instanceof RateLimitError ? "rate" : "error");
        });
    }, 900);
    return () => {
      clearTimeout(timer);
      ac.abort();
    };
  }, [quake.id]);

  const color = magColor(quake.magnitude);
  const band = magBand(quake.magnitude);
  const local = new Date(quake.time).toLocaleString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    timeZoneName: "short",
  });

  return (
    <div className="pointer-events-auto flex max-h-[52dvh] w-full flex-col overflow-hidden rounded-2xl border border-edge bg-abyss/85 shadow-2xl backdrop-blur-2xl sm:max-h-[calc(100dvh-4.5rem)] sm:w-[360px]">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-edge/60 p-4" style={{ background: `${color}12` }}>
        <div>
          <div className="flex items-baseline gap-2">
            <span className="font-display text-4xl font-bold tabular-nums" style={{ color }}>
              M{quake.magnitude?.toFixed(1)}
            </span>
            <span className="text-[11px] uppercase tracking-[0.18em] text-ink-soft">{band.label}</span>
          </div>
          <p className="mt-1 text-sm leading-snug text-ink">{quake.place}</p>
        </div>
        <button onClick={onClose} className="shrink-0 text-ink-faint transition-colors hover:text-ink" aria-label="Close">
          ✕
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {/* Time block */}
        <div className="border-b border-edge/60 p-4">
          <p className="text-[10px] uppercase tracking-[0.18em] text-ink-faint">Time since event</p>
          <p className="font-display text-2xl font-semibold text-ink tabular-nums">
            {formatElapsed(quake.time)}
          </p>
          <div className="mt-2 space-y-0.5 font-mono text-[11px] text-ink-soft">
            <p>{local}</p>
            <p className="text-ink-faint">your timezone · {clientTz}</p>
          </div>
        </div>

        {/* Facts grid */}
        <div className="grid grid-cols-2 gap-px border-b border-edge/60 bg-edge/40">
          <Fact label="Depth" value={`${quake.depth.toFixed(0)} km`} />
          <Fact label="Coordinates" value={`${quake.lat.toFixed(2)}, ${quake.lng.toFixed(2)}`} />
          <Fact label="Felt reports" value={quake.felt != null ? quake.felt.toLocaleString() : "—"} />
          <Fact
            label="Tsunami"
            value={quake.tsunami ? "⚠ Possible" : "No"}
            valueColor={quake.tsunami ? "#ec4a3b" : undefined}
          />
        </div>

        {/* Source link */}
        <div className="border-b border-edge/60 p-4">
          <a
            href={quake.url}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-lg border border-edge px-3 py-1.5 text-[11px] text-ink-soft transition-colors hover:border-pulse hover:text-ink"
          >
            Official details ↗
          </a>
        </div>

        {/* Related news */}
        <div className="p-4">
          <p className="mb-2.5 flex items-center gap-2 text-[10px] uppercase tracking-[0.18em] text-ink-faint">
            Related news
            {newsState === "loading" && (
              <span className="breathe inline-block h-1.5 w-1.5 rounded-full bg-pulse" />
            )}
          </p>

          {newsState === "loading" && <p className="text-xs text-ink-faint">Searching coverage…</p>}
          {newsState === "rate" && (
            <p className="text-xs text-ink-faint">News service busy — try another event in a few seconds.</p>
          )}
          {newsState === "error" && <p className="text-xs text-ink-faint">Couldn't load news right now.</p>}
          {newsState === "done" && news.length === 0 && (
            <p className="text-xs text-ink-faint">No related coverage found yet for this event.</p>
          )}

          <div className="space-y-2">
            {news.map((a) => (
              <a
                key={a.url}
                href={a.url}
                target="_blank"
                rel="noreferrer"
                className="flex gap-3 rounded-lg border border-transparent p-2 transition-colors hover:border-edge hover:bg-void/50"
              >
                {a.image && (
                  <img
                    src={a.image}
                    alt=""
                    loading="lazy"
                    className="h-12 w-12 shrink-0 rounded-md object-cover"
                    onError={(e) => (e.currentTarget.style.display = "none")}
                  />
                )}
                <span className="min-w-0">
                  <span className="line-clamp-2 text-xs leading-snug text-ink">{a.title}</span>
                  <span className="mt-0.5 block truncate font-mono text-[10px] text-ink-faint">
                    {a.domain} · {new Date(a.date).toLocaleDateString()}
                  </span>
                </span>
              </a>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function Fact({ label, value, valueColor }: { label: string; value: string; valueColor?: string }) {
  return (
    <div className="bg-abyss/85 px-4 py-3">
      <p className="text-[10px] uppercase tracking-[0.15em] text-ink-faint">{label}</p>
      <p className="font-mono text-sm" style={{ color: valueColor ?? "var(--color-ink)" }}>
        {value}
      </p>
    </div>
  );
}
