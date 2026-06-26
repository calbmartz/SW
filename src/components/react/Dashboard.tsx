import { useCallback, useEffect, useRef, useState } from "react";
import { gsap } from "gsap";
import { fetchQuakes, type FeedMagnitude, type FeedWindow, type Quake } from "../../lib/usgs";
import { mergeQuake, MAG_BANDS } from "../../lib/seismic";
import { connectEmsc, type WsStatus } from "../../lib/emsc";
import { ensureAudio, playQuake } from "../../lib/sound";
import type { AnomalyResult } from "../../lib/anomaly";
import QuakeMap from "./QuakeMap";
import Controls from "./Controls";
import StatsRail from "./StatsRail";
import LiveFeed from "./LiveFeed";
import AlertConfig, { type AlertSettings } from "./AlertConfig";
import ForecastPanel from "./ForecastPanel";
import AnomalyPanel from "./AnomalyPanel";
import EventDetail from "./EventDetail";

// EMSC pushes new events in real time, so USGS polling becomes a slower
// background reconciliation rather than the primary freshness mechanism.
const RECONCILE_MS = 300_000;
const EMSC_BUFFER = 80;

function magThreshold(mag: FeedMagnitude): number {
  if (mag === "all") return -1;
  if (mag === "significant") return 4.5;
  return Number(mag);
}

type TabId = "controls" | "feed" | "forecast" | "ai" | "alerts";
const TABS: { id: TabId; label: string }[] = [
  { id: "controls", label: "Map" },
  { id: "feed", label: "Feed" },
  { id: "forecast", label: "Forecast" },
  { id: "ai", label: "AI" },
  { id: "alerts", label: "Alerts" },
];

export default function Dashboard() {
  const [quakes, setQuakes] = useState<Quake[]>([]);
  const [mag, setMag] = useState<FeedMagnitude>("2.5");
  const [window, setWindow] = useState<FeedWindow>("day");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [flyTo, setFlyTo] = useState<[number, number, number, number] | null>(null);
  const [showHeatmap, setShowHeatmap] = useState(false);
  const [anomalyCells, setAnomalyCells] = useState<AnomalyResult[]>([]);
  const [status, setStatus] = useState<"loading" | "live" | "error">("loading");
  const [wire, setWire] = useState<WsStatus>("connecting");
  const [lastPush, setLastPush] = useState<number | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [tab, setTab] = useState<TabId>("controls");
  const [immersive, setImmersive] = useState(false);
  const [about, setAbout] = useState(false);
  const [soundOn, setSoundOn] = useState(true);

  const abortRef = useRef<AbortController | null>(null);
  const emscBuf = useRef<Quake[]>([]);
  const thresholdRef = useRef(magThreshold(mag));
  thresholdRef.current = magThreshold(mag);
  const soundRef = useRef(soundOn);
  soundRef.current = soundOn;
  const scope = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    abortRef.current?.abort();
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      const res = await fetchQuakes(mag, window, ac.signal);
      let merged = res.quakes;
      const min = magThreshold(mag);
      for (const q of emscBuf.current) {
        if ((q.magnitude ?? 0) >= min) merged = mergeQuake(merged, q);
      }
      setQuakes(merged);
      setUpdatedAt(res.generated);
      setStatus("live");
    } catch (e) {
      if ((e as Error).name !== "AbortError") setStatus("error");
    }
  }, [mag, window]);

  useEffect(() => {
    setStatus("loading");
    load();
    const t = setInterval(load, RECONCILE_MS);
    return () => {
      clearInterval(t);
      abortRef.current?.abort();
    };
  }, [load]);

  // Real-time push from EMSC.
  useEffect(() => {
    const client = connectEmsc((q) => {
      const isNew = !emscBuf.current.some((x) => x.id === q.id);
      const buf = emscBuf.current.filter((x) => x.id !== q.id);
      buf.unshift(q);
      emscBuf.current = buf.slice(0, EMSC_BUFFER);
      setLastPush(Date.now());
      const passes = (q.magnitude ?? 0) >= thresholdRef.current;
      if (passes) setQuakes((prev) => mergeQuake(prev, q));
      // Audio ping for genuinely new events that pass the current filter.
      if (isNew && passes && soundRef.current) playQuake(q.magnitude ?? 0);
    }, setWire);
    return () => client.close();
  }, []);

  // Restore the sound preference; unlock the AudioContext on first gesture.
  useEffect(() => {
    const saved = localStorage.getItem("seismic-watch:sound");
    if (saved != null) setSoundOn(saved === "1");
    const unlock = () => ensureAudio();
    // NOTE: `window` is shadowed by the time-window state here — use globalThis.
    globalThis.addEventListener("pointerdown", unlock, { once: true });
    globalThis.addEventListener("keydown", unlock, { once: true });
    return () => {
      globalThis.removeEventListener("pointerdown", unlock);
      globalThis.removeEventListener("keydown", unlock);
    };
  }, []);

  // GSAP entrance.
  useEffect(() => {
    const ctx = gsap.context(() => {
      gsap.from(".dock", { x: -48, opacity: 0, duration: 0.9, ease: "power3.out", delay: 0.15 });
      gsap.from(".topbar > *", { y: -24, opacity: 0, duration: 0.7, stagger: 0.08, ease: "power3.out", delay: 0.3 });
      gsap.from(".legend", { y: 24, opacity: 0, duration: 0.7, ease: "power3.out", delay: 0.5 });
    }, scope);
    return () => ctx.revert();
  }, []);

  const onSettings = useCallback((_s: AlertSettings) => {}, []);
  const selected = quakes.find((q) => q.id === selectedId) ?? null;

  return (
    <div ref={scope} className="relative h-screen w-screen overflow-hidden bg-void">
      {/* Full-bleed map */}
      <div className="absolute inset-0">
        <QuakeMap
          quakes={quakes}
          selectedId={selectedId}
          onSelect={setSelectedId}
          flyToBounds={flyTo}
          showHeatmap={showHeatmap}
          anomalyCells={anomalyCells}
        />
      </div>

      {/* Top-right cluster */}
      <div className="topbar pointer-events-none absolute right-3 top-3 z-30 flex items-center gap-2">
        <button
          onClick={() => {
            const next = !soundOn;
            setSoundOn(next);
            localStorage.setItem("seismic-watch:sound", next ? "1" : "0");
            if (next) {
              ensureAudio();
              playQuake(3); // confirmation blip
            }
          }}
          className="pointer-events-auto rounded-full border border-edge bg-abyss/80 px-3.5 py-1.5 text-[11px] font-medium text-ink-soft backdrop-blur-xl transition-colors hover:border-pulse hover:text-ink"
          title={soundOn ? "Mute new-event sound" : "Play a sound on new events"}
        >
          {soundOn ? "🔊 Sound" : "🔇 Muted"}
        </button>
        <button
          onClick={() => setAbout(true)}
          className="pointer-events-auto rounded-full border border-edge bg-abyss/80 px-3.5 py-1.5 text-[11px] font-medium text-ink-soft backdrop-blur-xl transition-colors hover:border-pulse hover:text-ink"
        >
          About &amp; safety
        </button>
        <button
          onClick={() => setImmersive((v) => !v)}
          className="pointer-events-auto rounded-full border border-edge bg-abyss/80 px-3.5 py-1.5 text-[11px] font-medium text-ink-soft backdrop-blur-xl transition-colors hover:border-pulse hover:text-ink"
        >
          {immersive ? "◧ Show panel" : "⛶ Immersive"}
        </button>
      </div>

      {/* Selected event detail (top-right, below the buttons) */}
      {selected && (
        <div className="pointer-events-none absolute right-3 top-14 z-30">
          <EventDetail quake={selected} onClose={() => setSelectedId(null)} />
        </div>
      )}

      {/* Left command dock */}
      <div
        className={`dock pointer-events-none absolute left-3 top-3 z-30 flex h-[calc(100vh-1.5rem)] w-[360px] max-w-[calc(100vw-1.5rem)] flex-col transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)] ${
          immersive ? "-translate-x-[130%]" : "translate-x-0"
        }`}
      >
        <div className="pointer-events-auto flex h-full flex-col overflow-hidden rounded-3xl border border-edge bg-abyss/80 shadow-2xl backdrop-blur-2xl">
          {/* Brand + status */}
          <div className="flex items-center justify-between border-b border-edge/60 px-5 py-4">
            <div className="flex items-center gap-2">
              <span className="breathe inline-block h-2.5 w-2.5 rounded-full bg-pulse" />
              <span className="font-display text-sm font-bold tracking-tight text-ink">
                SEISMIC&nbsp;WATCH
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <StatusPill status={status} />
            </div>
          </div>

          {/* Wire + reconcile line */}
          <div className="flex items-center justify-between px-5 py-2.5">
            <WirePill wire={wire} lastPush={lastPush} />
            <span className="font-mono text-[10px] text-ink-faint">
              {updatedAt ? new Date(updatedAt).toLocaleTimeString() : "—"} · USGS+EMSC
            </span>
          </div>

          {/* Compact snapshot */}
          <div className="px-5 pb-3">
            <StatsRail quakes={quakes} />
          </div>

          {/* Tabs */}
          <div className="flex gap-1 border-y border-edge/60 px-3 py-2">
            {TABS.map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  setTab(t.id);
                  // The "Map" tab pulls the camera back out to the whole globe.
                  // Fresh array each press so the fly-to effect always re-fires.
                  if (t.id === "controls") setFlyTo([-179, -58, 179, 76]);
                }}
                className={`flex-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
                  tab === t.id ? "bg-pulse text-void" : "text-ink-soft hover:bg-edge hover:text-ink"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Tab content */}
          <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
            {tab === "controls" && (
              <Controls
                mag={mag}
                window={window}
                showHeatmap={showHeatmap}
                onMag={setMag}
                onWindow={setWindow}
                onRegion={setFlyTo}
                onHeatmap={setShowHeatmap}
              />
            )}
            {tab === "feed" && (
              <div className="h-full">
                <LiveFeed quakes={quakes} selectedId={selectedId} onSelect={setSelectedId} />
              </div>
            )}
            {tab === "forecast" && <ForecastPanel quake={selected} />}
            {tab === "ai" && <AnomalyPanel onRegion={setFlyTo} onResults={setAnomalyCells} />}
            {tab === "alerts" && <AlertConfig quakes={quakes} onSettings={onSettings} />}
          </div>
        </div>
      </div>

      {/* Magnitude legend */}
      <div className="legend pointer-events-none absolute bottom-3 left-1/2 z-20 flex -translate-x-1/2 flex-wrap items-center justify-center gap-x-4 gap-y-1 rounded-full border border-edge bg-abyss/80 px-5 py-2 backdrop-blur-xl">
        <span className="font-mono text-[9px] uppercase tracking-[0.2em] text-ink-faint">Magnitude</span>
        {MAG_BANDS.slice().reverse().map((b) => (
          <span key={b.label} className="flex items-center gap-1.5 text-[10px] text-ink-soft">
            <span className="inline-block h-2 w-2 rounded-full" style={{ background: b.color }} />
            {b.label}
          </span>
        ))}
      </div>

      {about && <AboutModal onClose={() => setAbout(false)} />}
    </div>
  );
}

function WirePill({ wire, lastPush }: { wire: WsStatus; lastPush: number | null }) {
  const [flash, setFlash] = useState(false);
  useEffect(() => {
    if (lastPush == null) return;
    setFlash(true);
    const t = setTimeout(() => setFlash(false), 1800);
    return () => clearTimeout(t);
  }, [lastPush]);

  const map = {
    connecting: { c: "#f4c020", t: "EMSC connecting" },
    open: { c: "#38e8c8", t: flash ? "event in" : "EMSC push" },
    closed: { c: "#ec4a3b", t: "EMSC offline" },
  }[wire];

  return (
    <span
      className="flex items-center gap-1.5 rounded-full border bg-void/60 px-2.5 py-0.5 text-[10px] uppercase tracking-wider transition-colors"
      style={{
        borderColor: flash ? map.c : "var(--color-edge)",
        color: flash ? map.c : "var(--color-ink-soft)",
      }}
    >
      <span
        className={`inline-block h-1.5 w-1.5 rounded-full ${wire === "open" ? "breathe" : ""}`}
        style={{ background: map.c, boxShadow: flash ? `0 0 10px ${map.c}` : "none" }}
      />
      {map.t}
    </span>
  );
}

function StatusPill({ status }: { status: "loading" | "live" | "error" }) {
  const map = {
    loading: { c: "#f4c020", t: "connecting" },
    live: { c: "#38e8c8", t: "live" },
    error: { c: "#ec4a3b", t: "offline" },
  }[status];
  return (
    <span className="flex items-center gap-1.5 rounded-full border border-edge bg-void/60 px-2.5 py-0.5 text-[10px] uppercase tracking-wider text-ink-soft">
      <span
        className="inline-block h-1.5 w-1.5 rounded-full"
        style={{ background: map.c, boxShadow: status === "live" ? `0 0 8px ${map.c}` : "none" }}
      />
      {map.t}
    </span>
  );
}

function AboutModal({ onClose }: { onClose: () => void }) {
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    gsap.from(card.current, { y: 24, opacity: 0, scale: 0.98, duration: 0.4, ease: "power3.out" });
  }, []);
  return (
    <div
      className="absolute inset-0 z-50 flex items-center justify-center bg-void/70 px-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        ref={card}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[85vh] w-full max-w-lg overflow-y-auto rounded-3xl border border-edge bg-abyss/95 p-8 shadow-2xl"
      >
        <div className="mb-4 flex items-start justify-between">
          <h2 className="headline text-2xl font-bold text-ink">Detect the Earth. Warn the world.</h2>
          <button onClick={onClose} className="text-ink-faint transition-colors hover:text-ink">✕</button>
        </div>
        <p className="mb-5 text-sm leading-relaxed text-ink-soft">
          Real-time global seismic monitoring fusing the <span className="text-ink">USGS</span>{" "}
          catalog with the <span className="text-ink">EMSC</span> real-time push feed — visualized on
          a living map with probabilistic aftershock forecasts, an in-browser ML anomaly nowcast, and
          location-aware alerts.
        </p>

        <div className="space-y-3 text-sm">
          {[
            ["Lead time saves lives", "Detecting fast P-waves ahead of destructive S-waves buys seconds to a minute — enough to drop, cover, hold on, and to stop trains, close gas valves, and pause elevators."],
            ["Built for everywhere", "Open USGS/EMSC feeds and probabilistic forecasting let under-instrumented, densely populated regions map risk and prepare — no national seismic budget required."],
          ].map(([h, b]) => (
            <div key={h} className="rounded-2xl border border-edge bg-void/40 p-4">
              <p className="font-display font-semibold text-ink">{h}</p>
              <p className="mt-1 leading-relaxed text-ink-soft">{b}</p>
            </div>
          ))}
        </div>

        <div className="mt-5 rounded-2xl border border-seismic-3/30 bg-seismic-3/5 p-4">
          <p className="mb-1 font-mono text-[11px] uppercase tracking-[0.2em] text-seismic-3">
            On "prediction"
          </p>
          <p className="text-sm leading-relaxed text-ink-soft">
            No technology — AI included — can reliably predict the exact time, place and size of a
            future earthquake. This platform <span className="text-ink">detects</span>,{" "}
            <span className="text-ink">warns</span>, and <span className="text-ink">forecasts
            probabilities</span>. Anything claiming certainty about the future is misinformation. For
            life-safety, always follow your local authority.
          </p>
        </div>

        <p className="mt-5 text-center font-mono text-[10px] text-ink-faint">
          Data: USGS · EMSC · Built with Astro · GSAP · MapLibre · TensorFlow.js
        </p>
      </div>
    </div>
  );
}
