/**
 * Probabilistic aftershock forecasting — the Reasenberg & Jones (1989, 1994)
 * model, which is what the USGS itself uses for its operational aftershock
 * forecasts. It combines two empirical laws:
 *
 *   • Omori–Utsu law      — aftershock rate decays as (t + c)^(-p)
 *   • Gutenberg–Richter    — magnitude–frequency: log10 N = a - b·M
 *
 * Combined, the rate of aftershocks of magnitude ≥ M at time t (days) after a
 * mainshock of magnitude Mm is:
 *
 *   λ(t, M) = 10^(a + b·(Mm − M)) · (t + c)^(−p)
 *
 * Expected count in a time window [t1, t2] integrates the Omori term. The
 * probability of *at least one* such event is Poisson: P = 1 − e^(−N).
 *
 * IMPORTANT — this is a PROBABILITY, not a prediction. It says nothing about
 * exactly when or where the next aftershock will strike, only the statistical
 * likelihood given how aftershock sequences behave on average.
 */

/** Generic ("Reasenberg–Jones") sequence parameters — USGS generic model. */
export interface RJParams {
  a: number; // productivity
  b: number; // Gutenberg–Richter slope (~1)
  p: number; // Omori decay exponent
  c: number; // Omori time offset (days)
}

// Generic California parameters (Reasenberg & Jones 1994) — a reasonable
// global default when no region-specific calibration is available.
export const GENERIC_RJ: RJParams = { a: -1.67, b: 0.91, p: 1.08, c: 0.05 };

/**
 * Expected number of aftershocks with magnitude ≥ minMag in the time window
 * [t1, t2] days after the mainshock.
 */
export function expectedAftershocks(
  mainMag: number,
  minMag: number,
  t1: number,
  t2: number,
  rj: RJParams = GENERIC_RJ,
): number {
  const { a, b, p, c } = rj;
  const k = Math.pow(10, a + b * (mainMag - minMag));
  // ∫ (t+c)^(-p) dt  from t1..t2
  let omori: number;
  if (Math.abs(p - 1) < 1e-6) {
    omori = Math.log(t2 + c) - Math.log(t1 + c);
  } else {
    omori = (Math.pow(t2 + c, 1 - p) - Math.pow(t1 + c, 1 - p)) / (1 - p);
  }
  return Math.max(0, k * omori);
}

/** Probability of ≥1 aftershock of magnitude ≥ minMag in [t1, t2] (Poisson). */
export function aftershockProbability(
  mainMag: number,
  minMag: number,
  t1: number,
  t2: number,
  rj: RJParams = GENERIC_RJ,
): number {
  const n = expectedAftershocks(mainMag, minMag, t1, t2, rj);
  return 1 - Math.exp(-n);
}

export interface ForecastRow {
  minMag: number;
  label: string;
  /** probability of ≥1 such event in the window (0..1) */
  prob: number;
  /** expected count (mean) in the window */
  expected: number;
}

export interface AftershockForecast {
  mainMag: number;
  windowDays: number;
  /** hours since the mainshock, used as t1 so the forecast starts "now" */
  elapsedDays: number;
  rows: ForecastRow[];
  /** the headline: chance of a damaging (≥M5) aftershock in the window */
  damagingProb: number;
}

/**
 * Build a forecast table for a mainshock, looking forward `windowDays` from now.
 * `elapsedMs` is how long ago the mainshock occurred (so we integrate from the
 * present, not from t=0).
 */
export function buildForecast(
  mainMag: number,
  elapsedMs: number,
  windowDays: number,
  rj: RJParams = GENERIC_RJ,
): AftershockForecast {
  const elapsedDays = Math.max(elapsedMs / 86_400_000, 1 / 1440); // ≥ 1 min
  const t1 = elapsedDays;
  const t2 = elapsedDays + windowDays;

  // Magnitude bins from M3 up to ~ the mainshock magnitude.
  const bins: { minMag: number; label: string }[] = [
    { minMag: 3, label: "M3+ (widely felt)" },
    { minMag: 4, label: "M4+ (strongly felt)" },
    { minMag: 5, label: "M5+ (potentially damaging)" },
    { minMag: 6, label: "M6+ (damaging)" },
  ].filter((b) => b.minMag <= mainMag + 0.5);

  const rows: ForecastRow[] = bins.map((b) => ({
    minMag: b.minMag,
    label: b.label,
    prob: aftershockProbability(mainMag, b.minMag, t1, t2, rj),
    expected: expectedAftershocks(mainMag, b.minMag, t1, t2, rj),
  }));

  return {
    mainMag,
    windowDays,
    elapsedDays,
    rows,
    damagingProb: aftershockProbability(mainMag, 5, t1, t2, rj),
  };
}

/** A mainshock worth forecasting on — significant enough to drive a sequence. */
export const FORECAST_MIN_MAG = 5.0;
