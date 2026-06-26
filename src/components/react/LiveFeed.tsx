import { useEffect, useRef } from "react";
import type { Quake } from "../../lib/usgs";
import { magColor, magBand, timeAgo } from "../../lib/seismic";

interface Props {
  quakes: Quake[];
  selectedId: string | null;
  onSelect: (id: string) => void;
}

export default function LiveFeed({ quakes, selectedId, onSelect }: Props) {
  const selectedRef = useRef<HTMLButtonElement>(null);

  // Keep the selected row in view when selection is driven from the map.
  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [selectedId]);

  return (
    <div className="flex h-full flex-col">
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[10px] uppercase tracking-[0.18em] text-ink-faint">Live feed</p>
        <span className="flex items-center gap-1.5 text-[10px] text-ink-faint">
          <span className="breathe inline-block h-1.5 w-1.5 rounded-full bg-pulse" />
          streaming
        </span>
      </div>
      <div className="-mr-1 flex-1 space-y-1 overflow-y-auto pr-1">
        {quakes.map((q) => {
          const active = q.id === selectedId;
          return (
            <button
              key={q.id}
              ref={active ? selectedRef : null}
              onClick={() => onSelect(q.id)}
              className={`flex w-full items-center gap-3 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                active
                  ? "border-pulse/60 bg-pulse/10"
                  : "border-transparent hover:border-edge hover:bg-void/50"
              }`}
            >
              <span
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md font-display text-sm font-bold tabular-nums"
                style={{
                  color: magColor(q.magnitude),
                  background: `${magColor(q.magnitude)}1a`,
                }}
              >
                {q.magnitude?.toFixed(1)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-xs text-ink">{q.place}</span>
                <span className="block text-[10px] text-ink-faint">
                  {magBand(q.magnitude).label} · {q.depth.toFixed(0)} km
                  {q.tsunami ? " · ⚠" : ""}
                </span>
              </span>
              <span className="shrink-0 font-mono text-[10px] text-ink-faint">
                {timeAgo(q.time)}
              </span>
            </button>
          );
        })}
        {quakes.length === 0 && (
          <p className="px-2 py-6 text-center text-xs text-ink-faint">
            No events in this window.
          </p>
        )}
      </div>
    </div>
  );
}
