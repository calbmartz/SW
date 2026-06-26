/**
 * three.js particle-shockwave overlay.
 *
 * A transparent three.js canvas sits over the map. Each "shockwave" is an
 * additive-blended particle burst + an expanding ring, positioned in *screen
 * space* by projecting the epicenter's lng/lat with map.project() every frame.
 *
 * Screen-space (rather than a map-coupled custom layer) is deliberate: it's
 * immune to the globe / terrain / tilt projection-matrix quirks a WebGL custom
 * layer would hit, while still being genuine three.js with shaders/blending.
 */

import * as THREE from "three";
import type { Map as MlMap, LngLatLike } from "maplibre-gl";

function makeSprite(): THREE.Texture {
  const s = 64;
  const c = document.createElement("canvas");
  c.width = c.height = s;
  const g = c.getContext("2d")!;
  const grd = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  grd.addColorStop(0, "rgba(255,255,255,1)");
  grd.addColorStop(0.3, "rgba(255,255,255,0.85)");
  grd.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = grd;
  g.fillRect(0, 0, s, s);
  const t = new THREE.CanvasTexture(c);
  t.needsUpdate = true;
  return t;
}

interface Wave {
  lng: number;
  lat: number;
  start: number;
  dur: number;
  n: number;
  angle: Float32Array;
  speed: Float32Array;
  maxR: number;
  size: number;
  points: THREE.Points;
  ring: THREE.Mesh;
  flash: THREE.Sprite;
}

export class ShockwaveFX {
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.OrthographicCamera;
  private map: MlMap;
  private sprite: THREE.Texture;
  private waves: Wave[] = [];
  private raf = 0;
  // Shockwaves only show at the wide/globe view; hidden once zoomed in.
  private static GATE_ZOOM = 4;

  constructor(canvas: HTMLCanvasElement, map: MlMap) {
    this.map = map;
    this.renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true });
    this.renderer.setClearColor(0x000000, 0);
    this.scene = new THREE.Scene();
    // Pixel-space camera: y=0 at top → matches map.project() coordinates.
    this.camera = new THREE.OrthographicCamera(0, 1, 0, 1, -1000, 1000);
    this.sprite = makeSprite();
    this.resize();
  }

  resize(): void {
    const c = this.renderer.domElement;
    const w = c.clientWidth || c.parentElement?.clientWidth || window.innerWidth;
    const h = c.clientHeight || c.parentElement?.clientHeight || window.innerHeight;
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h, false);
    this.camera.left = 0;
    this.camera.right = w;
    this.camera.top = 0;
    this.camera.bottom = h;
    this.camera.updateProjectionMatrix();
  }

  trigger(lng: number, lat: number, mag: number, colorHex: string): void {
    if (this.map.getZoom() >= ShockwaveFX.GATE_ZOOM) return; // hidden when zoomed in
    const m = Math.max(1, mag);
    const n = Math.round(36 + m * 12);
    const angle = new Float32Array(n);
    const speed = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      angle[i] = Math.random() * Math.PI * 2;
      speed[i] = (90 + Math.random() * 150) * (0.7 + m * 0.12);
    }
    const color = new THREE.Color(colorHex);

    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    const pmat = new THREE.PointsMaterial({
      size: 6 + m * 1.8,
      map: this.sprite,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      sizeAttenuation: false,
      blending: THREE.AdditiveBlending,
      color,
    });
    const points = new THREE.Points(geo, pmat);
    points.frustumCulled = false;
    points.renderOrder = 3;
    this.scene.add(points);

    // Thick expanding shock ring (unit RingGeometry scaled to px each frame).
    const rgeo = new THREE.RingGeometry(0.9, 1.0, 96);
    const rmat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      depthTest: false,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    const ring = new THREE.Mesh(rgeo, rmat);
    ring.frustumCulled = false;
    ring.renderOrder = 2;
    this.scene.add(ring);

    // Quick central flash.
    const flash = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: this.sprite,
        color,
        transparent: true,
        depthTest: false,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      }),
    );
    flash.renderOrder = 1;
    this.scene.add(flash);

    this.waves.push({
      lng,
      lat,
      start: performance.now(),
      dur: 1500 + m * 200,
      n,
      angle,
      speed,
      maxR: 80 + m * 60,
      size: 8 + m * 2.2,
      points,
      ring,
      flash,
    });
    if (!this.raf) this.raf = requestAnimationFrame(this.loop);
  }

  private loop = (): void => {
    const now = performance.now();
    // Suppress entirely while zoomed in (e.g. user zoomed in mid-animation).
    const hidden = this.map.getZoom() >= ShockwaveFX.GATE_ZOOM;
    for (let wi = this.waves.length - 1; wi >= 0; wi--) {
      const wv = this.waves[wi];
      const t = (now - wv.start) / wv.dur;
      if (t >= 1) {
        this.disposeWave(wv);
        this.waves.splice(wi, 1);
        continue;
      }
      wv.points.visible = wv.ring.visible = wv.flash.visible = !hidden;
      if (hidden) continue;
      const sp = this.map.project([wv.lng, wv.lat] as LngLatLike);
      const ease = 1 - Math.pow(1 - t, 2);
      const fade = 1 - t;

      const pos = wv.points.geometry.getAttribute("position") as THREE.BufferAttribute;
      for (let i = 0; i < wv.n; i++) {
        const d = ease * wv.speed[i];
        pos.setXYZ(i, sp.x + Math.cos(wv.angle[i]) * d, sp.y + Math.sin(wv.angle[i]) * d, 0);
      }
      pos.needsUpdate = true;
      const pmat = wv.points.material as THREE.PointsMaterial;
      pmat.opacity = fade;
      pmat.size = wv.size * (0.55 + 0.45 * fade);

      // Shock ring: expanding annulus that thins and fades.
      const r = Math.max(2, ease * wv.maxR);
      wv.ring.position.set(sp.x, sp.y, 0);
      wv.ring.scale.set(r, r, 1);
      (wv.ring.material as THREE.MeshBasicMaterial).opacity = fade * 0.9;

      // Flash: a bright core that pops then fades out fast.
      const flashT = Math.min(1, t / 0.35);
      const flashSize = wv.size * (3 + flashT * 6);
      wv.flash.position.set(sp.x, sp.y, 0);
      wv.flash.scale.set(flashSize, flashSize, 1);
      (wv.flash.material as THREE.SpriteMaterial).opacity = Math.max(0, 1 - flashT) * 0.9;
    }

    this.renderer.render(this.scene, this.camera);
    if (this.waves.length) {
      this.raf = requestAnimationFrame(this.loop);
    } else {
      this.raf = 0;
      this.renderer.clear();
    }
  };

  private disposeWave(wv: Wave): void {
    this.scene.remove(wv.points, wv.ring, wv.flash);
    wv.points.geometry.dispose();
    (wv.points.material as THREE.Material).dispose();
    wv.ring.geometry.dispose();
    (wv.ring.material as THREE.Material).dispose();
    (wv.flash.material as THREE.Material).dispose();
  }

  dispose(): void {
    if (this.raf) cancelAnimationFrame(this.raf);
    this.waves.forEach((w) => this.disposeWave(w));
    this.waves = [];
    this.sprite.dispose();
    this.renderer.dispose();
  }
}
