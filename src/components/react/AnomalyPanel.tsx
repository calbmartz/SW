import { useEffect, useState } from "react";
import { fetchQuakes } from "../../lib/usgs";
import { buildFeatureMatrix, type CellFeatures } from "../../lib/features";
import { runAnomalyScan, type AnomalyResult, type ScanProgress } from "../../lib/anomaly";

interface Props {
  /** fly the map to a region's bounds when an anomaly row is clicked */
  onRegion: (bounds: [number, number, number, number]) => void;
  /** publish scan results so the map can overlay them as grid cells */
  onResults: (cells: AnomalyResult[]) => void;
}

type Phase = "idle" | "loading" | "ready" | "training" | "done" | "error";

export default function AnomalyPanel({ onRegion, onResults }: Props) {
  const [phase, setPhase] = useState<Phase>("loading");
  const [cells, setCells] = useState<CellFeatures[]>([]);
  const [progress, setProgress] = useState<ScanProgress | null>(null);
  const [results, setResults] = useState<AnomalyResult[]>([]);
  const [overlay, setOverlay] = useState(true);
  const [err, setErr] = useState<string>("");

  // Pull a broad 30-day M2.5+ catalog (independent of the display filter) so
  // there's enough data to learn a meaningful "normal".
  useEffect(() => {
    let alive = true;
    fetchQuakes("2.5", "month")
      .then((r) => {
        if (!alive) return;
        const matrix = buildFeatureMatrix(r.quakes, 5, 6);
        setCells(matrix);
        setPhase("ready");
      })
      .catch(() => alive && setPhase("error"));
    return () => {
      alive = false;
    };
  }, []);

  const scan = async () => {
    setPhase("training");
    setProgress(null);
    setErr("");
    onResults([]);
    try {
      const res = await runAnomalyScan(cells, (p) => setProgress(p));
      setResults(res);
      onResults(overlay ? res : []);
      setPhase("done");
    } catch (e) {
      setErr((e as Error).message);
      setPhase("error");
    }
  };

  return (
    <div className="space-y-3">
      <p className="text-[11px] leading-relaxed text-ink-soft">
        An autoencoder trains <span className="text-ink">in your browser</span> on recent global
        seismicity and flags regions whose current statistics stand out from the norm.
      </p>

      {phase === "loading" && <p className="text-xs text-ink-faint">Loading 30-day catalog…</p>}

      {(phase === "ready" || phase === "done") && (
        <div className="flex items-center justify-between rounded-lg border border-edge bg-void/40 px-3 py-2">
          <span className="text-[11px] text-ink-soft">
            <span className="font-mono text-ink">{cells.length}</span> active regions ·{" "}
            7 features each
          </span>
          <button
            onClick={scan}
            className="rounded-md bg-pulse px-3 py-1 text-[11px] font-semibold text-void transition-transform hover:scale-[1.03]"
          >
            {phase === "done" ? "Re-run scan" : "Run AI scan"}
          </button>
        </div>
      )}

      {phase === "training" && (
        <div className="rounded-lg border border-edge bg-void/40 px-3 py-2.5">
          <div className="mb-1.5 flex justify-between text-[11px]">
            <span className="text-ink-soft">Training autoencoder…</span>
            <span className="font-mono text-ink-faint">
              {progress ? `${progress.epoch}/${progress.totalEpochs}` : "init"}
            </span>
          </div>
          <div className="h-1.5 overflow-hidden rounded bg-void">
            <div
              className="h-full bg-pulse transition-all"
              style={{ width: `${progress ? (progress.epoch / progress.totalEpochs) * 100 : 5}%` }}
            />
          </div>
          {progress && (
            <p className="mt-1.5 font-mono text-[10px] text-ink-faint">
              loss {progress.loss.toFixed(4)}
            </p>
          )}
        </div>
      )}

      {phase === "error" && (
        <p className="text-xs text-seismic-5">{err || "Couldn't load the catalog."}</p>
      )}

      {phase === "done" && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <p className="text-[10px] uppercase tracking-[0.18em] text-ink-faint">
              Most anomalous regions now
            </p>
            <button
              onClick={() => {
                const next = !overlay;
                setOverlay(next);
                onResults(next ? results : []);
              }}
              className={`rounded px-2 py-0.5 text-[10px] font-medium transition-colors ${
                overlay ? "bg-pulse/15 text-pulse" : "text-ink-faint hover:text-ink"
              }`}
            >
              {overlay ? "on map ✓" : "on map"}
            </button>
          </div>
          {results.slice(0, 6).map((r) => (
            <button
              key={r.key}
              onClick={() => onRegion(r.bounds)}
              className="flex w-full items-center gap-3 rounded-lg border border-transparent px-2 py-1.5 text-left transition-colors hover:border-edge hover:bg-void/50"
            >
              <span className="flex h-8 w-12 shrink-0 items-center justify-center rounded font-mono text-[11px] font-bold"
                style={{ color: scoreColor(r.score), background: `${scoreColor(r.score)}1a` }}>
                {(r.score * 100).toFixed(0)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs text-ink">
                  {fmtCoord(r.centroid.lat, r.centroid.lng)}
                </span>
                <span className="block font-mono text-[10px] text-ink-faint">
                  b={r.bValue.toFixed(2)} · {r.count} ev · max M{r.maxMag.toFixed(1)}
                </span>
              </span>
              <span className="shrink-0 text-[10px] text-ink-faint">↗</span>
            </button>
          ))}
        </div>
      )}

      <p className="text-[10px] leading-relaxed text-ink-faint">
        ⚠ Experimental nowcasting. A high score means a region is{" "}
        <span className="text-ink-soft">statistically unusual right now</span> — not that a quake is
        coming. This is a research signal, not a prediction.
      </p>
    </div>
  );
}

function scoreColor(score: number): string {
  if (score > 0.75) return "#ec4a3b";
  if (score > 0.5) return "#f7811e";
  if (score > 0.25) return "#f4c020";
  return "#38e8c8";
}

function fmtCoord(lat: number, lng: number): string {
  const ns = lat >= 0 ? "N" : "S";
  const ew = lng >= 0 ? "E" : "W";
  return `${Math.abs(lat).toFixed(1)}°${ns}, ${Math.abs(lng).toFixed(1)}°${ew}`;
}
