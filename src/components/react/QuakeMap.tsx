import { useEffect, useRef } from "react";
import maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { FeatureCollection } from "geojson";
import type { Quake } from "../../lib/usgs";
import { magColor } from "../../lib/seismic";
import { ShockwaveFX } from "../../lib/shockwave";

interface Props {
  quakes: Quake[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** [west, south, east, north] — flies the camera when this changes */
  flyToBounds: [number, number, number, number] | null;
  /** show the regional seismicity heatmap layer */
  showHeatmap: boolean;
  /** ML anomaly cells to overlay as colored grid squares */
  anomalyCells: AnomalyCell[];
}

interface AnomalyCell {
  key: string;
  /** [west, south, east, north] */
  bounds: [number, number, number, number];
  /** 0..1 anomaly score */
  score: number;
}

// Keyless dark raster basemap (CARTO + OSM) with a subtle terrain hillshade
// from the free Terrarium DEM (AWS open data) — no token required.
const PLATES_URL =
  "https://raw.githubusercontent.com/fraxen/tectonicplates/master/GeoJSON/PB2002_boundaries.json";

const STYLE: maplibregl.StyleSpecification = {
  version: 8,
  projection: { type: "globe" },
  sky: {
    "sky-color": "#0a1226",
    "horizon-color": "#1c2742",
    "fog-color": "#05060a",
    "sky-horizon-blend": 0.6,
    "horizon-fog-blend": 0.5,
    "fog-ground-blend": 0.4,
    "atmosphere-blend": ["interpolate", ["linear"], ["zoom"], 0, 0.9, 5, 0.1, 8, 0],
  },
  sources: {
    carto: {
      type: "raster",
      tiles: [
        "https://a.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
        "https://b.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
        "https://c.basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png",
      ],
      tileSize: 256,
      attribution: "© OpenStreetMap · © CARTO",
    },
    dem: {
      type: "raster-dem",
      tiles: ["https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"],
      encoding: "terrarium",
      tileSize: 256,
      maxzoom: 12,
      attribution: "Terrain: Mapzen / AWS Open Data",
    },
    plates: {
      type: "geojson",
      data: PLATES_URL,
      attribution: "Plate boundaries: Hugo Ahlenius / Peter Bird",
    },
  },
  layers: [
    { id: "bg", type: "background", paint: { "background-color": "#05060a" } },
    { id: "carto", type: "raster", source: "carto", paint: { "raster-opacity": 0.78 } },
    {
      id: "hillshade",
      type: "hillshade",
      source: "dem",
      paint: {
        "hillshade-exaggeration": 0.42,
        "hillshade-shadow-color": "#000308",
        "hillshade-highlight-color": "#243149",
        "hillshade-accent-color": "#0a0c12",
      },
    },
    {
      id: "plates",
      type: "line",
      source: "plates",
      paint: {
        "line-color": "#f7811e",
        "line-width": ["interpolate", ["linear"], ["zoom"], 0, 0.5, 5, 1.4],
        "line-opacity": 0.35,
        "line-dasharray": [3, 2],
      },
    },
  ],
};

const emptyFC = (): FeatureCollection => ({ type: "FeatureCollection", features: [] });

/** Rough impact/highlight radius (km) for the selected-zone pulse, by magnitude. */
function impactRadiusKm(mag: number): number {
  return Math.min(1400, Math.pow(2, Math.max(0, mag - 1)) * 3);
}

/** Geodesic ring coordinates around a point. */
function ringCoords(lng: number, lat: number, radiusKm: number, points: number): [number, number][] {
  const R = 6371;
  const latR = (lat * Math.PI) / 180;
  const lngR = (lng * Math.PI) / 180;
  const d = radiusKm / R;
  const coords: [number, number][] = [];
  for (let i = 0; i <= points; i++) {
    const brng = (i / points) * 2 * Math.PI;
    const lat2 = Math.asin(Math.sin(latR) * Math.cos(d) + Math.cos(latR) * Math.sin(d) * Math.cos(brng));
    const lng2 =
      lngR + Math.atan2(Math.sin(brng) * Math.sin(d) * Math.cos(latR), Math.cos(d) - Math.sin(latR) * Math.sin(lat2));
    coords.push([(lng2 * 180) / Math.PI, (lat2 * 180) / Math.PI]);
  }
  return coords;
}

/** Geodesic circle polygon around a point, for the pulsing focus ring. */
function circlePolygon(lng: number, lat: number, radiusKm: number): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: [
      { type: "Feature", properties: {}, geometry: { type: "Polygon", coordinates: [ringCoords(lng, lat, radiusKm, 72)] } },
    ],
  };
}

/**
 * 3D "energy column" per epicenter — a hexagonal prism extruded to a height
 * that grows with magnitude (energy ∝ 10^1.5M, so columns scale dramatically).
 */
function columnsGeoJSON(quakes: Quake[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: quakes
      .filter((q) => q.magnitude != null)
      .map((q) => {
        const m = q.magnitude!;
        // Smooth, readable height ramp (metres): ~70 km at M3 → ~335 km at M8.
        const height = Math.max(15_000, Math.pow(m, 1.6) * 12_000);
        return {
          type: "Feature" as const,
          properties: { height, color: magColor(m) },
          geometry: { type: "Polygon" as const, coordinates: [ringCoords(q.lng, q.lat, 6 + m * 3, 6)] },
        };
      }),
  };
}

function toGeoJSON(quakes: Quake[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: quakes.map((q) => ({
      type: "Feature",
      geometry: { type: "Point", coordinates: [q.lng, q.lat] },
      properties: {
        id: q.id,
        mag: q.magnitude ?? 0,
        place: q.place,
        depth: q.depth,
        color: magColor(q.magnitude),
      },
    })),
  };
}

function anomalyGeoJSON(cells: AnomalyCell[]): FeatureCollection {
  return {
    type: "FeatureCollection",
    features: cells.map((c) => {
      const [w, s, e, n] = c.bounds;
      return {
        type: "Feature",
        properties: { key: c.key, score: c.score },
        geometry: {
          type: "Polygon",
          coordinates: [[[w, s], [e, s], [e, n], [w, n], [w, s]]],
        },
      };
    }),
  };
}

export default function QuakeMap({
  quakes,
  selectedId,
  onSelect,
  flyToBounds,
  showHeatmap,
  anomalyCells,
}: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const readyRef = useRef(false);
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const showHeatmapRef = useRef(showHeatmap);
  showHeatmapRef.current = showHeatmap;
  const anomalyRef = useRef(anomalyCells);
  anomalyRef.current = anomalyCells;
  const quakesRef = useRef(quakes);
  quakesRef.current = quakes;
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const introRef = useRef(false);
  // Lets a deliberate navigation (region select / Map tab) abort the intro tour.
  const tourCancelRef = useRef(false);
  const waitAbortRef = useRef<(() => void) | null>(null);
  // Spotlight overlay + pulsing-ring animation + spotlight move handler.
  const spotlightRef = useRef<HTMLDivElement>(null);
  const focusAnimRef = useRef<number | null>(null);
  const spotMoveRef = useRef<(() => void) | null>(null);
  const terrainOnRef = useRef(false);
  const hoverPopupRef = useRef<maplibregl.Popup | null>(null);
  // three.js particle-shockwave overlay + new-event tracking.
  const fxCanvasRef = useRef<HTMLCanvasElement>(null);
  const fxRef = useRef<ShockwaveFX | null>(null);
  const knownIdsRef = useRef<Set<string>>(new Set());

  // Init map once.
  useEffect(() => {
    if (!containerRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: STYLE,
      center: [10, 20],
      zoom: 2.4,
      attributionControl: { compact: true },
      maxZoom: 9,
      renderWorldCopies: true,
    });
    mapRef.current = map;
    map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");

    // Keep the canvas sized to its container (full-screen layout / panel toggles).
    const ro = new ResizeObserver(() => {
      map.resize();
      fxRef.current?.resize();
    });
    ro.observe(containerRef.current);

    map.on("error", (e) => console.warn("[map]", e.error?.message ?? e));

    map.on("load", () => {
      map.resize();
      map.addSource("quakes", { type: "geojson", data: toGeoJSON([]) });

      // ML anomaly grid cells (added first so quake points render on top).
      map.addSource("anomaly", { type: "geojson", data: anomalyGeoJSON([]) });
      const anomalyColor: maplibregl.ExpressionSpecification = [
        "interpolate", ["linear"], ["get", "score"],
        0, "#38e8c8",
        0.5, "#f4c020",
        0.75, "#f7811e",
        1, "#ec4a3b",
      ];
      map.addLayer({
        id: "anomaly-fill",
        type: "fill",
        source: "anomaly",
        paint: {
          "fill-color": anomalyColor,
          "fill-opacity": ["interpolate", ["linear"], ["get", "score"], 0, 0.08, 1, 0.35],
        },
      });
      map.addLayer({
        id: "anomaly-line",
        type: "line",
        source: "anomaly",
        paint: { "line-color": anomalyColor, "line-width": 1, "line-opacity": 0.6 },
      });

      // Regional seismicity heatmap (nowcasting-style density of where energy
      // is currently concentrated). Hidden until toggled on.
      map.addLayer({
        id: "quake-heat",
        type: "heatmap",
        source: "quakes",
        maxzoom: 8,
        layout: { visibility: "none" },
        paint: {
          "heatmap-weight": ["interpolate", ["linear"], ["get", "mag"], 0, 0, 8, 1],
          "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 0, 0.7, 8, 2.4],
          "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 0, 14, 8, 46],
          "heatmap-opacity": 0.65,
          "heatmap-color": [
            "interpolate", ["linear"], ["heatmap-density"],
            0, "rgba(5,6,10,0)",
            0.2, "#38e8c8",
            0.4, "#8be04a",
            0.6, "#f4c020",
            0.8, "#f7811e",
            1, "#ec4a3b",
          ],
        },
      });

      // 3D energy columns (fill-extrusion) — rise with magnitude when zoomed in.
      map.addSource("columns", { type: "geojson", data: emptyFC() });
      map.addLayer({
        id: "energy-columns",
        type: "fill-extrusion",
        source: "columns",
        layout: { visibility: "none" },
        paint: {
          "fill-extrusion-color": ["get", "color"],
          "fill-extrusion-height": ["get", "height"],
          "fill-extrusion-base": 0,
          "fill-extrusion-opacity": 0.55,
        },
      });

      // Pulsing focus ring around the selected event (the highlighted "zone").
      map.addSource("focus", { type: "geojson", data: emptyFC() });
      map.addLayer({
        id: "focus-fill",
        type: "fill",
        source: "focus",
        paint: { "fill-color": "#f4f6fb", "fill-opacity": 0 },
      });
      map.addLayer({
        id: "focus-line",
        type: "line",
        source: "focus",
        paint: { "line-color": "#f4f6fb", "line-width": 1.5, "line-opacity": 0 },
      });

      // Soft glow halo
      map.addLayer({
        id: "quake-glow",
        type: "circle",
        source: "quakes",
        paint: {
          "circle-color": ["get", "color"],
          "circle-blur": 1,
          "circle-opacity": 0.4,
          "circle-radius": [
            "interpolate", ["linear"], ["get", "mag"],
            0, 6, 4, 16, 6, 30, 8, 52,
          ],
        },
      });

      // Solid core
      map.addLayer({
        id: "quake-core",
        type: "circle",
        source: "quakes",
        paint: {
          "circle-color": ["get", "color"],
          "circle-stroke-color": "#05060a",
          "circle-stroke-width": 1,
          "circle-opacity": 0.95,
          "circle-radius": [
            "interpolate", ["linear"], ["get", "mag"],
            0, 3.5, 2, 4.5, 4, 7.5, 6, 13, 8, 22,
          ],
        },
      });

      // Selected ring
      map.addLayer({
        id: "quake-selected",
        type: "circle",
        source: "quakes",
        filter: ["==", ["get", "id"], ""],
        paint: {
          "circle-color": "transparent",
          "circle-stroke-color": "#f4f6fb",
          "circle-stroke-width": 2,
          "circle-radius": [
            "interpolate", ["linear"], ["get", "mag"],
            0, 8, 4, 14, 6, 22, 8, 34,
          ],
        },
      });

      const onClick = (e: maplibregl.MapLayerMouseEvent) => {
        const id = e.features?.[0]?.properties?.id as string | undefined;
        if (id) onSelectRef.current(id);
      };
      map.on("click", "quake-core", onClick);
      map.on("click", "quake-glow", onClick);

      // Hover tooltip on epicenters.
      const popup = new maplibregl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: "quake-tip" });
      hoverPopupRef.current = popup;
      map.on("mousemove", "quake-core", (e) => {
        map.getCanvas().style.cursor = "pointer";
        const f = e.features?.[0];
        if (!f) return;
        const p = f.properties as { mag: number; place: string };
        popup
          .setLngLat(e.lngLat)
          .setHTML(
            `<span style="color:${magColor(p.mag)};font-weight:700">M${Number(p.mag).toFixed(1)}</span>` +
              `<span style="opacity:.8"> · ${p.place}</span>`,
          )
          .addTo(map);
      });
      map.on("mouseleave", "quake-core", () => {
        map.getCanvas().style.cursor = "";
        popup.remove();
      });

      // Raise real 3D terrain + energy columns only when zoomed in (keeps the
      // globe clean far out).
      map.on("zoom", () => {
        const z = map.getZoom();
        try {
          if (z >= 4 && !terrainOnRef.current) {
            map.setTerrain({ source: "dem", exaggeration: 1.4 });
            map.setLayoutProperty("energy-columns", "visibility", "visible");
            terrainOnRef.current = true;
          } else if (z < 4 && terrainOnRef.current) {
            map.setTerrain(null);
            map.setLayoutProperty("energy-columns", "visibility", "none");
            terrainOnRef.current = false;
          }
        } catch {
          /* terrain unsupported in this context — ignore */
        }
      });

      // Breathing pulse on the focus ring.
      let phase = 0;
      const pulse = () => {
        phase += 0.045;
        const s = (Math.sin(phase) + 1) / 2; // 0..1
        if (map.getLayer("focus-fill")) {
          map.setPaintProperty("focus-fill", "fill-opacity", 0.04 + s * 0.12);
          map.setPaintProperty("focus-line", "line-opacity", 0.3 + s * 0.5);
        }
        focusAnimRef.current = requestAnimationFrame(pulse);
      };
      focusAnimRef.current = requestAnimationFrame(pulse);

      readyRef.current = true;
      map.setLayoutProperty("quake-heat", "visibility", showHeatmapRef.current ? "visible" : "none");
      const src = map.getSource("quakes") as maplibregl.GeoJSONSource | undefined;
      src?.setData(toGeoJSON(quakes));
      const aSrc = map.getSource("anomaly") as maplibregl.GeoJSONSource | undefined;
      aSrc?.setData(anomalyGeoJSON(anomalyRef.current));
      const cSrc = map.getSource("columns") as maplibregl.GeoJSONSource | undefined;
      cSrc?.setData(columnsGeoJSON(quakes));

      // three.js shockwave overlay.
      if (fxCanvasRef.current) fxRef.current = new ShockwaveFX(fxCanvasRef.current, map);
    });

    return () => {
      ro.disconnect();
      if (focusAnimRef.current) cancelAnimationFrame(focusAnimRef.current);
      hoverPopupRef.current?.remove();
      fxRef.current?.dispose();
      fxRef.current = null;
      map.remove();
      mapRef.current = null;
      readyRef.current = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Update anomaly overlay when results change.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    const src = map.getSource("anomaly") as maplibregl.GeoJSONSource | undefined;
    src?.setData(anomalyGeoJSON(anomalyCells));
  }, [anomalyCells]);

  // Toggle the heatmap layer.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    map.setLayoutProperty("quake-heat", "visibility", showHeatmap ? "visible" : "none");
  }, [showHeatmap]);

  // Update data when quakes change; fire a shockwave for genuinely new events.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    (map.getSource("quakes") as maplibregl.GeoJSONSource | undefined)?.setData(toGeoJSON(quakes));
    (map.getSource("columns") as maplibregl.GeoJSONSource | undefined)?.setData(columnsGeoJSON(quakes));

    const known = knownIdsRef.current;
    const seeding = known.size === 0; // don't burst the whole initial backlog
    for (const q of quakes) {
      if (known.has(q.id)) continue;
      known.add(q.id);
      if (!seeding && (q.magnitude ?? 0) >= 4) {
        fxRef.current?.trigger(q.lng, q.lat, q.magnitude ?? 0, magColor(q.magnitude));
      }
    }
  }, [quakes]);

  // Animated shockwave rings on the strongest live events.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];
    const strong = quakes
      .filter((q) => (q.magnitude ?? 0) >= 4.5)
      .sort((a, b) => (b.magnitude ?? 0) - (a.magnitude ?? 0))
      .slice(0, 14);
    for (const q of strong) {
      const color = magColor(q.magnitude);
      const el = document.createElement("div");
      el.style.cssText = "width:0;height:0;pointer-events:none;";
      // Two staggered rings → a radar-ping shockwave.
      for (const delay of [0, 1.2]) {
        const ring = document.createElement("span");
        ring.className = "shockwave";
        ring.style.cssText =
          `position:absolute;left:0;top:0;width:26px;height:26px;margin:-13px;border-radius:9999px;` +
          `border:2px solid ${color};box-shadow:0 0 12px ${color};animation-delay:${delay}s;`;
        el.appendChild(ring);
      }
      markersRef.current.push(
        new maplibregl.Marker({ element: el }).setLngLat([q.lng, q.lat]).addTo(map),
      );
    }
  }, [quakes]);

  // Cinematic intro tour — fly through the most significant recent quakes once,
  // then pull back to the whole globe. Aborts on any user interaction.
  useEffect(() => {
    const cleanups: (() => void)[] = [];
    const stopped = () => tourCancelRef.current;
    const wait = (ms: number) =>
      new Promise<void>((res) => {
        const t = setTimeout(() => {
          waitAbortRef.current = null;
          res();
        }, ms);
        waitAbortRef.current = () => {
          clearTimeout(t);
          waitAbortRef.current = null;
          res();
        };
        cleanups.push(() => clearTimeout(t));
      });

    const poll = setInterval(() => {
      const map = mapRef.current;
      if (!map || !readyRef.current || introRef.current) return;
      if (quakesRef.current.length === 0) return;
      introRef.current = true;
      clearInterval(poll);
      void runTour(map);
    }, 300);
    cleanups.push(() => clearInterval(poll));

    async function runTour(map: maplibregl.Map) {
      const tops = [...quakesRef.current]
        .sort((a, b) => b.significance - a.significance || (b.magnitude ?? 0) - (a.magnitude ?? 0))
        .slice(0, 4);
      if (!tops.length) return;

      // Any user gesture on the map cancels the tour.
      const canvas = map.getCanvas();
      const abort = () => {
        tourCancelRef.current = true;
        waitAbortRef.current?.();
      };
      const evs = ["mousedown", "wheel", "touchstart"];
      evs.forEach((ev) => canvas.addEventListener(ev, abort, { once: true }));
      cleanups.push(() => evs.forEach((ev) => canvas.removeEventListener(ev, abort)));

      await wait(900);
      for (const q of tops) {
        if (stopped()) break;
        onSelectRef.current(q.id);
        // selecting drives the tilt-in via the selected-quake effect
        await wait(2700);
      }
      if (!stopped()) {
        onSelectRef.current(""); // clear selection → drops spotlight/ring
        map.flyTo({ center: [10, 20], zoom: 2.4, pitch: 0, bearing: 0, speed: 0.6, curve: 1.5, essential: true });
      }
    }

    return () => {
      tourCancelRef.current = true;
      cleanups.forEach((fn) => fn());
    };
  }, []);

  // Highlight + fly to selected quake: focus ring, spotlight, 3D tilt-in.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current) return;
    map.setFilter("quake-selected", ["==", ["get", "id"], selectedId ?? ""]);

    const focusSrc = map.getSource("focus") as maplibregl.GeoJSONSource | undefined;
    const spot = spotlightRef.current;

    // Tear down any previous spotlight move-handler.
    if (spotMoveRef.current) {
      map.off("move", spotMoveRef.current);
      spotMoveRef.current = null;
    }

    const q = selectedId ? quakes.find((x) => x.id === selectedId) : null;

    if (!q) {
      focusSrc?.setData(emptyFC());
      if (spot) spot.style.opacity = "0";
      return;
    }

    // Pulsing focus ring sized to the quake's rough impact radius.
    const color = magColor(q.magnitude);
    map.setPaintProperty("focus-fill", "fill-color", color);
    map.setPaintProperty("focus-line", "line-color", color);
    focusSrc?.setData(circlePolygon(q.lng, q.lat, impactRadiusKm(q.magnitude ?? 0)));

    // Spotlight: dim the rest of the map around the epicenter.
    if (spot) {
      const update = () => {
        const p = map.project([q.lng, q.lat]);
        spot.style.background =
          `radial-gradient(circle at ${p.x}px ${p.y}px, ` +
          `transparent 90px, rgba(5,6,10,0) 120px, rgba(5,6,10,0.55) 360px)`;
      };
      update();
      spotMoveRef.current = update;
      map.on("move", update);
      spot.style.opacity = "1";
    }

    // Fly in with a cinematic tilt so the terrain "pulls out" in 3D.
    map.flyTo({
      center: [q.lng, q.lat],
      zoom: Math.max(map.getZoom(), 5.2),
      pitch: 55,
      bearing: -12,
      speed: 1.05,
      curve: 1.6,
      essential: true,
    });
  }, [selectedId, quakes]);

  // Cinematic fly-to-region. A deliberate navigation also aborts the intro tour.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !readyRef.current || !flyToBounds) return;
    tourCancelRef.current = true;
    waitAbortRef.current?.();
    const [w, s, e, n] = flyToBounds;
    // A whole-world request → return to the framed "planet" home view.
    if (e - w > 300) {
      map.flyTo({ center: [10, 20], zoom: 2.4, pitch: 0, bearing: 0, duration: 2000, curve: 1.5, essential: true });
    } else {
      map.fitBounds(
        [
          [w, s],
          [e, n],
        ],
        { padding: 80, duration: 2200, curve: 1.5, pitch: 0, bearing: 0, essential: true },
      );
    }
  }, [flyToBounds]);

  return (
    <div className="relative h-full w-full">
      <div ref={containerRef} className="h-full w-full" />
      {/* three.js particle-shockwave overlay (synced to the map each frame). */}
      <canvas ref={fxCanvasRef} className="pointer-events-none absolute inset-0 z-[6] h-full w-full" />
      {/* Spotlight overlay — dims the map around the selected epicenter. */}
      <div
        ref={spotlightRef}
        className="pointer-events-none absolute inset-0 z-[5] opacity-0 transition-opacity duration-500"
      />
    </div>
  );
}
