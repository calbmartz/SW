import { useMemo, useState } from "react";
import type { Quake } from "../../lib/usgs";
import { buildForecast, FORECAST_MIN_MAG } from "../../lib/forecast";
import { magColor } from "../../lib/seismic";

interface Props {
  /** the currently selected quake, if any */
  quake: Quake | null;
}

const WINDOWS = [
  { days: 1, label: "24h" },
  { days: 7, label: "7 days" },
  { days: 30, label: "30 days" },
];

function pct(p: number): string {
  if (p >= 0.995) return ">99%";
  if (p < 0.005) return "<1%";
  return `${Math.round(p * 100)}%`;
}

export default function ForecastPanel({ quake }: Props) {
  const [windowDays, setWindowDays] = useState(7);

  const forecast = useMemo(() => {
    if (!quake || (quake.magnitude ?? 0) < FORECAST_MIN_MAG) return null;
    return buildForecast(quake.magnitude!, Date.now() - quake.time, windowDays);
  }, [quake, windowDays]);

  if (!quake) {
    return (
      <p className="text-xs leading-relaxed text-ink-faint">
        Select an event of <span className="text-ink-soft">M{FORECAST_MIN_MAG.toFixed(1)}+</span> on
        the map or feed to see its probabilistic aftershock forecast.
      </p>
    );
  }

  if (!forecast) {
    return (
      <p className="text-xs leading-relaxed text-ink-faint">
        <span className="font-mono" style={{ color: magColor(quake.magnitude) }}>
          M{quake.magnitude?.toFixed(1)}
        </span>{" "}
        is below the M{FORECAST_MIN_MAG.toFixed(1)} mainshock threshold — aftershock sequences from
        smaller events aren't statistically meaningful to forecast.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {/* Headline probability */}
      <div className="rounded-xl border border-edge bg-void/40 p-3">
        <p className="text-[10px] uppercase tracking-[0.18em] text-ink-faint">
          Chance of a damaging M5+ aftershock
        </p>
        <p className="font-display text-3xl font-bold text-seismic-5">
          {pct(forecast.damagingProb)}
          <span className="ml-2 text-xs font-normal text-ink-faint">
            within {WINDOWS.find((w) => w.days === windowDays)?.label}
          </span>
        </p>
      </div>

      {/* Window toggle */}
      <div className="flex gap-1 rounded-lg bg-void/60 p-1">
        {WINDOWS.map((w) => (
          <button
            key={w.days}
            onClick={() => setWindowDays(w.days)}
            className={`flex-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
              windowDays === w.days ? "bg-pulse text-void" : "text-ink-soft hover:bg-edge"
            }`}
          >
            {w.label}
          </button>
        ))}
      </div>

      {/* Forecast table */}
      <div className="space-y-1.5">
        {forecast.rows.map((r) => (
          <div key={r.minMag} className="flex items-center gap-2">
            <span className="w-32 shrink-0 text-[11px] text-ink-soft">{r.label}</span>
            <div className="relative h-4 flex-1 overflow-hidden rounded bg-void/60">
              <div
                className="absolute inset-y-0 left-0 rounded"
                style={{ width: `${Math.min(100, r.prob * 100)}%`, background: magColor(r.minMag) }}
              />
            </div>
            <span className="w-10 shrink-0 text-right font-mono text-[11px] text-ink">
              {pct(r.prob)}
            </span>
          </div>
        ))}
      </div>

      <p className="text-[10px] leading-relaxed text-ink-faint">
        Reasenberg–Jones model (Omori–Utsu × Gutenberg–Richter), generic parameters. These are{" "}
        <span className="text-ink-soft">probabilities, not predictions</span> — they describe how
        aftershock sequences behave on average, not when or where the next one will strike.
      </p>
    </div>
  );
}
