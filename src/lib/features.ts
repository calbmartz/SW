/**
 * Seismicity feature extraction for the ML nowcasting layer.
 *
 * We grid the globe into cells, then summarize each cell's recent earthquake
 * catalog into a fixed feature vector. These are established descriptors used
 * in statistical seismology — not invented signals:
 *
 *   • event count            — how active the cell is
 *   • b-value                — Gutenberg–Richter slope (Aki 1965 MLE). Lower
 *                              b can indicate higher differential stress.
 *   • mean / max magnitude   — size distribution
 *   • energy release rate    — Σ 10^(1.5M) normalized by time span
 *   • mean depth             — shallow vs deep seismicity
 *   • inter-event CoV        — temporal clustering (burstiness vs steady)
 *
 * The anomaly model learns the *normal* joint distribution of these features
 * across all active cells and flags cells that don't fit it.
 */

import type { Quake } from "./usgs";

export interface CellFeatures {
  key: string;
  centroid: { lat: number; lng: number };
  bounds: [number, number, number, number]; // w,s,e,n
  count: number;
  /** raw feature vector fed to the model (same order as FEATURE_NAMES) */
  vector: number[];
  bValue: number;
  maxMag: number;
}

export const FEATURE_NAMES = [
  "log_count",
  "b_value",
  "mean_mag",
  "max_mag",
  "log_energy_rate",
  "mean_depth",
  "interevent_cov",
] as const;

const LN10 = Math.LN10;

/** Aki (1965) maximum-likelihood b-value estimate. */
function bValue(mags: number[], binWidth = 0.1): number {
  if (mags.length < 5) return 1.0; // not enough data → assume the global norm
  const mc = Math.min(...mags); // crude completeness threshold = smallest observed
  const mean = mags.reduce((a, b) => a + b, 0) / mags.length;
  const denom = mean - (mc - binWidth / 2);
  if (denom <= 0) return 1.0;
  const b = 1 / (LN10 * denom);
  // Clamp to a physically plausible range.
  return Math.min(2.5, Math.max(0.3, b));
}

/** Coefficient of variation of inter-event times (0 = perfectly periodic). */
function interEventCoV(timesMs: number[]): number {
  if (timesMs.length < 3) return 1.0;
  const sorted = [...timesMs].sort((a, b) => a - b);
  const dt: number[] = [];
  for (let i = 1; i < sorted.length; i++) dt.push(sorted[i] - sorted[i - 1]);
  const mean = dt.reduce((a, b) => a + b, 0) / dt.length;
  if (mean === 0) return 1.0;
  const variance = dt.reduce((a, b) => a + (b - mean) ** 2, 0) / dt.length;
  return Math.sqrt(variance) / mean;
}

function cellKey(lat: number, lng: number, size: number): string {
  const la = Math.floor(lat / size) * size;
  const lo = Math.floor(lng / size) * size;
  return `${la},${lo}`;
}

/**
 * Build per-cell feature vectors. `gridSize` is the cell edge in degrees;
 * cells with fewer than `minEvents` quakes are dropped (too noisy to learn).
 */
export function buildFeatureMatrix(
  quakes: Quake[],
  gridSize = 5,
  minEvents = 6,
): CellFeatures[] {
  const groups = new Map<string, Quake[]>();
  for (const q of quakes) {
    if (q.magnitude == null) continue;
    const key = cellKey(q.lat, q.lng, gridSize);
    (groups.get(key) ?? groups.set(key, []).get(key)!).push(q);
  }

  const out: CellFeatures[] = [];
  for (const [key, qs] of groups) {
    if (qs.length < minEvents) continue;
    const mags = qs.map((q) => q.magnitude!) as number[];
    const depths = qs.map((q) => q.depth);
    const times = qs.map((q) => q.time);

    const count = qs.length;
    const meanMag = mags.reduce((a, b) => a + b, 0) / count;
    const maxMag = Math.max(...mags);
    const meanDepth = depths.reduce((a, b) => a + b, 0) / count;
    const b = bValue(mags);

    const spanDays = Math.max((Math.max(...times) - Math.min(...times)) / 86_400_000, 1);
    const energy = mags.reduce((s, m) => s + Math.pow(10, 1.5 * m), 0);
    const energyRate = energy / spanDays;
    const cov = interEventCoV(times);

    const latC = qs.reduce((s, q) => s + q.lat, 0) / count;
    const lngC = qs.reduce((s, q) => s + q.lng, 0) / count;
    const [laBase, loBase] = key.split(",").map(Number);

    out.push({
      key,
      centroid: { lat: latC, lng: lngC },
      bounds: [loBase, laBase, loBase + gridSize, laBase + gridSize],
      count,
      bValue: b,
      maxMag,
      vector: [
        Math.log10(count + 1),
        b,
        meanMag,
        maxMag,
        Math.log10(energyRate + 1),
        meanDepth,
        cov,
      ],
    });
  }
  return out;
}

/** Z-score normalize each column; returns normalized rows + the stats used. */
export function normalize(matrix: number[][]): {
  data: number[][];
  mean: number[];
  std: number[];
} {
  const cols = matrix[0]?.length ?? 0;
  const mean = new Array(cols).fill(0);
  const std = new Array(cols).fill(0);
  for (const row of matrix) row.forEach((v, j) => (mean[j] += v));
  mean.forEach((_, j) => (mean[j] /= matrix.length));
  for (const row of matrix) row.forEach((v, j) => (std[j] += (v - mean[j]) ** 2));
  std.forEach((_, j) => (std[j] = Math.sqrt(std[j] / matrix.length) || 1));
  const data = matrix.map((row) => row.map((v, j) => (v - mean[j]) / std[j]));
  return { data, mean, std };
}
