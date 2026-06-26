import { useEffect, useRef, useState } from "react";
import type { Quake } from "../../lib/usgs";
import { energyTNT, magColor } from "../../lib/seismic";

/** Smooth count-up for headline numbers. */
function useCountUp(target: number, duration = 900) {
  const [val, setVal] = useState(0);
  const fromRef = useRef(0);
  useEffect(() => {
    const from = fromRef.current;
    const start = performance.now();
    let raf = 0;
    const tick = (t: number) => {
      const p = Math.min(1, (t - start) / duration);
      const eased = 1 - Math.pow(1 - p, 3);
      setVal(from + (target - from) * eased);
      if (p < 1) raf = requestAnimationFrame(tick);
      else fromRef.current = target;
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [target, duration]);
  return val;
}

export default function StatsRail({ quakes }: { quakes: Quake[] }) {
  const count = quakes.length;
  const maxMag = quakes.reduce((m, q) => Math.max(m, q.magnitude ?? 0), 0);
  const felt = quakes.reduce((s, q) => s + (q.felt ?? 0), 0);
  const tsunamis = quakes.filter((q) => q.tsunami).length;
  // Total energy across the set, expressed via the strongest-equivalent readout.
  const totalJoules = quakes.reduce(
    (s, q) => s + Math.pow(10, 1.5 * (q.magnitude ?? 0) + 4.8),
    0,
  );
  const equivMag = totalJoules > 0 ? (Math.log10(totalJoules) - 4.8) / 1.5 : 0;

  const animCount = useCountUp(count);
  const animMax = useCountUp(maxMag);

  return (
    <div className="grid grid-cols-2 gap-2">
      <Stat label="Events" value={Math.round(animCount).toLocaleString()} />
      <Stat
        label="Strongest"
        value={`M${animMax.toFixed(1)}`}
        color={magColor(maxMag)}
      />
      <Stat label="Felt reports" value={felt.toLocaleString()} />
      <Stat
        label="Tsunami flags"
        value={String(tsunamis)}
        color={tsunamis > 0 ? "#ec4a3b" : undefined}
      />
      <div className="col-span-2 rounded-lg border border-edge bg-void/40 px-3 py-2">
        <p className="text-[10px] uppercase tracking-[0.18em] text-ink-faint">
          Total energy released
        </p>
        <p className="font-display text-lg font-semibold text-ink">
          {energyTNT(equivMag)}{" "}
          <span className="text-xs font-normal text-ink-faint">
            ≈ M{equivMag.toFixed(1)} equivalent
          </span>
        </p>
      </div>
    </div>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="rounded-lg border border-edge bg-void/40 px-3 py-2">
      <p className="text-[10px] uppercase tracking-[0.18em] text-ink-faint">{label}</p>
      <p
        className="font-display text-xl font-semibold tabular-nums"
        style={{ color: color ?? "var(--color-ink)" }}
      >
        {value}
      </p>
    </div>
  );
}
