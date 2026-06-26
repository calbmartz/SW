import type { FeedMagnitude, FeedWindow } from "../../lib/usgs";
import { REGIONS } from "../../lib/seismic";

interface Props {
  mag: FeedMagnitude;
  window: FeedWindow;
  showHeatmap: boolean;
  onMag: (m: FeedMagnitude) => void;
  onWindow: (w: FeedWindow) => void;
  onRegion: (bounds: [number, number, number, number]) => void;
  onHeatmap: (v: boolean) => void;
}

const WINDOWS: { value: FeedWindow; label: string }[] = [
  { value: "hour", label: "1H" },
  { value: "day", label: "24H" },
  { value: "week", label: "7D" },
  { value: "month", label: "30D" },
];

const MAGS: { value: FeedMagnitude; label: string }[] = [
  { value: "all", label: "All" },
  { value: "1.0", label: "M1+" },
  { value: "2.5", label: "M2.5+" },
  { value: "4.5", label: "M4.5+" },
  { value: "significant", label: "Significant" },
];

function Segmented<T extends string>({
  options,
  value,
  onChange,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (v: T) => void;
}) {
  return (
    <div className="flex flex-wrap gap-1 rounded-lg bg-void/60 p-1">
      {options.map((o) => (
        <button
          key={o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-md px-2.5 py-1 text-[11px] font-medium transition-colors ${
            value === o.value
              ? "bg-pulse text-void"
              : "text-ink-soft hover:bg-edge hover:text-ink"
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export default function Controls({
  mag,
  window,
  showHeatmap,
  onMag,
  onWindow,
  onRegion,
  onHeatmap,
}: Props) {
  return (
    <div className="space-y-3">
      <div>
        <p className="mb-1.5 text-[10px] uppercase tracking-[0.18em] text-ink-faint">Time window</p>
        <Segmented options={WINDOWS} value={window} onChange={onWindow} />
      </div>
      <div>
        <p className="mb-1.5 text-[10px] uppercase tracking-[0.18em] text-ink-faint">Magnitude</p>
        <Segmented options={MAGS} value={mag} onChange={onMag} />
      </div>
      <div>
        <p className="mb-1.5 text-[10px] uppercase tracking-[0.18em] text-ink-faint">Fly to region</p>
        <select
          onChange={(e) => {
            const r = REGIONS.find((x) => x.name === e.target.value);
            if (r) onRegion(r.bounds);
          }}
          defaultValue="Whole Earth"
          className="w-full rounded-lg border border-edge bg-void/60 px-2.5 py-1.5 text-xs text-ink outline-none focus:border-pulse"
        >
          {REGIONS.map((r) => (
            <option key={r.name} value={r.name}>
              {r.name}
            </option>
          ))}
        </select>
      </div>
      <button
        onClick={() => onHeatmap(!showHeatmap)}
        className={`flex w-full items-center justify-between rounded-lg border px-2.5 py-1.5 text-[11px] transition-colors ${
          showHeatmap
            ? "border-pulse/60 bg-pulse/10 text-ink"
            : "border-edge bg-void/60 text-ink-soft hover:text-ink"
        }`}
      >
        <span>Seismicity heatmap</span>
        <span className="font-mono">{showHeatmap ? "ON" : "OFF"}</span>
      </button>
    </div>
  );
}
