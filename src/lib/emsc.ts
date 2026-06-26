/**
 * EMSC real-time WebSocket client.
 *
 * The European-Mediterranean Seismological Centre operates a public WebSocket
 * that *pushes* new and updated earthquake solutions the instant they're
 * published — no polling. This gives true real-time arrivals to complement the
 * authoritative USGS catalog (which we still poll for reconciliation).
 *
 * Endpoint: wss://www.seismicportal.eu/standing_order/websocket
 * Each message: { action: "create" | "update", data: <GeoJSON Feature> }
 */

import type { Quake } from "./usgs";

const EMSC_WS = "wss://www.seismicportal.eu/standing_order/websocket";

interface EmscFeature {
  geometry: { coordinates: [number, number, number] }; // lon, lat, depth
  id?: string;
  properties: {
    unid: string;
    mag: number;
    lon: number;
    lat: number;
    depth: number;
    time: string; // ISO
    flynn_region?: string;
    evtype?: string; // "ke" = known earthquake
    lastupdate?: string;
  };
}

interface EmscMessage {
  action: "create" | "update";
  data: EmscFeature;
}

export type WsStatus = "connecting" | "open" | "closed";

function normalize(f: EmscFeature): Quake {
  const p = f.properties;
  return {
    id: `emsc:${p.unid}`,
    magnitude: p.mag,
    place: p.flynn_region ?? "Unknown region",
    time: new Date(p.time).getTime(),
    updated: p.lastupdate ? new Date(p.lastupdate).getTime() : Date.now(),
    url: `https://www.seismicportal.eu/eventdetails.html?unid=${p.unid}`,
    felt: null,
    tsunami: false,
    significance: 0,
    type: p.evtype === "ke" ? "earthquake" : (p.evtype ?? "earthquake"),
    lng: p.lon ?? f.geometry.coordinates[0],
    lat: p.lat ?? f.geometry.coordinates[1],
    depth: p.depth ?? f.geometry.coordinates[2],
  };
}

export interface EmscClient {
  close: () => void;
}

/**
 * Connect to EMSC. `onQuake` fires for each create/update with a normalized
 * Quake and the action; `onStatus` reports connection state. Auto-reconnects
 * with backoff while not explicitly closed.
 */
export function connectEmsc(
  onQuake: (q: Quake, action: "create" | "update") => void,
  onStatus?: (s: WsStatus) => void,
): EmscClient {
  let ws: WebSocket | null = null;
  let closedByUser = false;
  let retry = 0;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

  const open = () => {
    onStatus?.("connecting");
    ws = new WebSocket(EMSC_WS);

    ws.onopen = () => {
      retry = 0;
      onStatus?.("open");
    };

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(ev.data as string) as EmscMessage;
        if (!msg.data?.properties || typeof msg.data.properties.mag !== "number") return;
        onQuake(normalize(msg.data), msg.action);
      } catch {
        /* ignore malformed frames */
      }
    };

    ws.onclose = () => {
      onStatus?.("closed");
      if (closedByUser) return;
      // Exponential backoff, capped at 30s.
      const delay = Math.min(30_000, 1000 * 2 ** retry++);
      reconnectTimer = setTimeout(open, delay);
    };

    ws.onerror = () => ws?.close();
  };

  open();

  return {
    close: () => {
      closedByUser = true;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      ws?.close();
    },
  };
}
