/**
 * Seismic presentation helpers — magnitude → color/label/energy.
 * Energy released scales ~10^(1.5·M), which is why a single number on the
 * Richter/moment scale hides enormous differences. We surface that.
 */

export interface MagBand {
  min: number;
  label: string;
  color: string;
  /** plain-language consequence, used in the legend + tooltips */
  effect: string;
}

export const MAG_BANDS: MagBand[] = [
  { min: 8, label: "Great", color: "#b3122e", effect: "Devastating over vast areas" },
  { min: 7, label: "Major", color: "#ec4a3b", effect: "Serious damage over large regions" },
  { min: 6, label: "Strong", color: "#f7811e", effect: "Damaging in populated areas" },
  { min: 5, label: "Moderate", color: "#f4c020", effect: "Felt widely, minor damage" },
  { min: 4, label: "Light", color: "#8be04a", effect: "Noticeable shaking" },
  { min: 0, label: "Minor", color: "#38e8c8", effect: "Rarely felt, instrument-detected" },
];

export function magBand(mag: number | null): MagBand {
  const m = mag ?? 0;
  return MAG_BANDS.find((b) => m >= b.min) ?? MAG_BANDS[MAG_BANDS.length - 1];
}

export function magColor(mag: number | null): string {
  return magBand(mag).color;
}

/** Marker radius in px, tuned so small quakes stay visible but big ones dominate. */
export function magRadius(mag: number | null): number {
  const m = mag ?? 0;
  return Math.max(4, Math.pow(Math.max(m, 0), 1.7) * 1.6);
}

/** Relative energy vs a M1.0 reference, for the "energy released" readout. */
export function energyTNT(mag: number | null): string {
  const m = mag ?? 0;
  // Joules ≈ 10^(1.5M + 4.8); 1 ton TNT ≈ 4.184e9 J
  const joules = Math.pow(10, 1.5 * m + 4.8);
  const tonsTNT = joules / 4.184e9;
  if (tonsTNT < 0.001) return `${(tonsTNT * 1000).toFixed(1)} kg TNT`;
  if (tonsTNT < 1000) return `${tonsTNT.toFixed(1)} t TNT`;
  if (tonsTNT < 1e6) return `${(tonsTNT / 1000).toFixed(1)} kt TNT`;
  return `${(tonsTNT / 1e6).toFixed(2)} Mt TNT`;
}

import type { Quake } from "./usgs";

/**
 * Merge a real-time (EMSC) quake into an existing list, de-duplicating the
 * same physical event that may also be reported by USGS. Returns a new list
 * sorted newest-first. Matching: same id, or within 70 km and 90 s.
 */
export function mergeQuake(list: Quake[], incoming: Quake): Quake[] {
  const byId = list.findIndex((q) => q.id === incoming.id);
  if (byId >= 0) {
    const next = list.slice();
    next[byId] = incoming;
    return next.sort((a, b) => b.time - a.time);
  }
  const dup = list.findIndex(
    (q) =>
      Math.abs(q.time - incoming.time) < 90_000 &&
      haversine(q.lat, q.lng, incoming.lat, incoming.lng) < 70,
  );
  if (dup >= 0) {
    const next = list.slice();
    if (incoming.updated >= next[dup].updated) next[dup] = incoming;
    return next;
  }
  return [incoming, ...list].sort((a, b) => b.time - a.time);
}

/** Great-circle distance in km. */
export function haversine(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const R = 6371;
  const dLat = ((bLat - aLat) * Math.PI) / 180;
  const dLng = ((bLng - aLng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((aLat * Math.PI) / 180) * Math.cos((bLat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

export function timeAgo(ms: number): string {
  const s = Math.floor((Date.now() - ms) / 1000);
  if (s < 60) return `${s}s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

/** Curated regions for the cinematic "zoom to country" control. */
export interface Region {
  name: string;
  /** [west, south, east, north] */
  bounds: [number, number, number, number];
}

export const REGIONS: Region[] = [
  { name: "Whole Earth", bounds: [-179, -60, 179, 75] },
  { name: "California / Cascadia", bounds: [-128, 31, -113, 49] },
  { name: "Japan", bounds: [128, 30, 146, 46] },
  { name: "Indonesia", bounds: [94, -11, 142, 7] },
  { name: "Chile / Peru", bounds: [-82, -40, -66, -2] },
  { name: "Türkiye / Anatolia", bounds: [25, 35, 45, 43] },
  { name: "Mexico", bounds: [-118, 14, -86, 33] },
  { name: "Mediterranean", bounds: [-6, 33, 30, 47] },
  { name: "New Zealand", bounds: [165, -48, 179, -33] },
  { name: "Himalaya / Nepal", bounds: [73, 26, 90, 36] },
];
