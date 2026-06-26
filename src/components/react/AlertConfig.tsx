import { useEffect, useRef, useState } from "react";
import type { Quake } from "../../lib/usgs";
import { magColor, haversine } from "../../lib/seismic";

export interface AlertSettings {
  enabled: boolean;
  minMag: number;
  lat: number | null;
  lng: number | null;
  radiusKm: number;
}

const KEY = "seismic-watch:alerts";
const DEFAULTS: AlertSettings = { enabled: false, minMag: 4.5, lat: null, lng: null, radiusKm: 500 };

function load(): AlertSettings {
  if (typeof localStorage === "undefined") return DEFAULTS;
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) ?? "{}") };
  } catch {
    return DEFAULTS;
  }
}

/** Does a quake match the alert criteria? */
export function matches(q: Quake, s: AlertSettings): boolean {
  if ((q.magnitude ?? 0) < s.minMag) return false;
  if (s.lat == null || s.lng == null) return true;
  return haversine(s.lat, s.lng, q.lat, q.lng) <= s.radiusKm;
}

interface Props {
  quakes: Quake[];
  onSettings: (s: AlertSettings) => void;
}

export default function AlertConfig({ quakes, onSettings }: Props) {
  const [s, setS] = useState<AlertSettings>(DEFAULTS);
  const [perm, setPerm] = useState<NotificationPermission>("default");
  const [geoStatus, setGeoStatus] = useState<string>("");
  const seenRef = useRef<Set<string>>(new Set());
  const hydrated = useRef(false);

  // Hydrate from storage on mount.
  useEffect(() => {
    const loaded = load();
    setS(loaded);
    onSettings(loaded);
    if (typeof Notification !== "undefined") setPerm(Notification.permission);
    // Seed "seen" so we don't alert on the entire initial backlog.
    quakes.forEach((q) => seenRef.current.add(q.id));
    hydrated.current = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (patch: Partial<AlertSettings>) => {
    const next = { ...s, ...patch };
    setS(next);
    localStorage.setItem(KEY, JSON.stringify(next));
    onSettings(next);
  };

  // Fire notifications for new matching quakes.
  useEffect(() => {
    if (!hydrated.current || !s.enabled || perm !== "granted") {
      quakes.forEach((q) => seenRef.current.add(q.id));
      return;
    }
    for (const q of quakes) {
      if (seenRef.current.has(q.id)) continue;
      seenRef.current.add(q.id);
      if (matches(q, s)) {
        new Notification(`⚠ M${q.magnitude?.toFixed(1)} earthquake`, {
          body: `${q.place} · ${q.depth.toFixed(0)} km deep`,
          icon: "/favicon.svg",
        });
      }
    }
  }, [quakes, s, perm]);

  const requestPerm = async () => {
    if (typeof Notification === "undefined") return;
    const p = await Notification.requestPermission();
    setPerm(p);
  };

  const locate = () => {
    setGeoStatus("locating…");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        update({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setGeoStatus("location set");
      },
      () => setGeoStatus("location denied"),
      { enableHighAccuracy: false, timeout: 8000 },
    );
  };

  const matchingNow = quakes.filter((q) => matches(q, s)).length;

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-[10px] uppercase tracking-[0.18em] text-ink-faint">Personal alerts</p>
        <button
          role="switch"
          aria-checked={s.enabled}
          onClick={() => {
            const turningOn = !s.enabled;
            update({ enabled: turningOn });
            if (turningOn && perm !== "granted") requestPerm();
          }}
          className={`relative h-5 w-9 rounded-full transition-colors ${
            s.enabled ? "bg-pulse" : "bg-edge"
          }`}
        >
          <span
            className={`absolute top-0.5 h-4 w-4 rounded-full bg-void transition-transform ${
              s.enabled ? "translate-x-4" : "translate-x-0.5"
            }`}
          />
        </button>
      </div>

      <div>
        <div className="mb-1 flex justify-between text-[11px]">
          <span className="text-ink-soft">Min magnitude</span>
          <span className="font-mono font-semibold" style={{ color: magColor(s.minMag) }}>
            M{s.minMag.toFixed(1)}
          </span>
        </div>
        <input
          type="range"
          min={1}
          max={8}
          step={0.5}
          value={s.minMag}
          onChange={(e) => update({ minMag: Number(e.target.value) })}
          className="w-full accent-[var(--color-pulse)]"
        />
      </div>

      <div>
        <div className="mb-1 flex justify-between text-[11px]">
          <span className="text-ink-soft">Radius from me</span>
          <span className="font-mono text-ink-soft">
            {s.lat == null ? "global" : `${s.radiusKm} km`}
          </span>
        </div>
        <input
          type="range"
          min={50}
          max={3000}
          step={50}
          value={s.radiusKm}
          disabled={s.lat == null}
          onChange={(e) => update({ radiusKm: Number(e.target.value) })}
          className="w-full accent-[var(--color-pulse)] disabled:opacity-40"
        />
      </div>

      <div className="flex items-center gap-2">
        <button
          onClick={locate}
          className="flex-1 rounded-lg border border-edge bg-void/60 px-2.5 py-1.5 text-[11px] text-ink-soft transition-colors hover:border-pulse hover:text-ink"
        >
          {s.lat == null ? "📍 Use my location" : "📍 Update location"}
        </button>
        {s.lat != null && (
          <button
            onClick={() => update({ lat: null, lng: null })}
            className="rounded-lg border border-edge px-2 py-1.5 text-[11px] text-ink-faint hover:text-ink"
            title="Clear location (alert globally)"
          >
            ✕
          </button>
        )}
      </div>

      <p className="text-[10px] leading-relaxed text-ink-faint">
        {geoStatus && <span className="text-ink-soft">{geoStatus} · </span>}
        {perm === "denied"
          ? "Notifications blocked in browser settings."
          : s.enabled
            ? `Watching for M${s.minMag}+ — ${matchingNow} current match${matchingNow === 1 ? "" : "es"}.`
            : "Toggle on to get a browser alert when a quake matches."}
      </p>
    </div>
  );
}
