/**
 * Procedural earthquake audio via the Web Audio API — no audio files.
 *
 * Three distinct sound *characters*, chosen by magnitude band, so a big quake
 * doesn't just sound louder — it sounds different and more alarming:
 *
 *   • light  (< M4.5) — short bright sine ping            (~0.45s)
 *   • medium (M4.5–7) — warm two-tone ping + sub thud     (~1–1.5s)
 *   • major  (≥ M7)   — deep tremolo rumble + noise quake
 *                       rumble + descending alarm motif   (~2.6–3s)
 *
 * Browsers suspend audio until a user gesture, so callers should invoke
 * ensureAudio() from a click/keydown once to unlock playback.
 */

let ctx: AudioContext | null = null;
let noiseBuf: AudioBuffer | null = null;

export function ensureAudio(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    if (!ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      ctx = new AC();
    }
    if (ctx.state === "suspended") void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

export type SoundProfile = "light" | "medium" | "major";

export function profileFor(magnitude: number): SoundProfile {
  if (magnitude >= 7) return "major";
  if (magnitude >= 4.5) return "medium";
  return "light";
}

/** Cached 3s white-noise buffer for the "rumble" layer. */
function noise(ac: AudioContext): AudioBufferSourceNode {
  if (!noiseBuf || noiseBuf.sampleRate !== ac.sampleRate) {
    const len = Math.floor(ac.sampleRate * 3);
    noiseBuf = ac.createBuffer(1, len, ac.sampleRate);
    const data = noiseBuf.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  }
  const src = ac.createBufferSource();
  src.buffer = noiseBuf;
  return src;
}

export function playQuake(magnitude: number): void {
  const ac = ensureAudio();
  if (!ac || ac.state !== "running") return;
  const m = Math.max(0, Math.min(9, magnitude));
  const profile = profileFor(m);
  if (profile === "major") playMajor(ac, m);
  else if (profile === "medium") playMedium(ac, m);
  else playLight(ac, m);
}

function playLight(ac: AudioContext, mag: number): void {
  const now = ac.currentTime;
  const dur = 0.45;
  const freq = Math.max(520, 900 - mag * 70);
  const g = ac.createGain();
  g.gain.setValueAtTime(0.0001, now);
  g.gain.exponentialRampToValueAtTime(0.16, now + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  const o = ac.createOscillator();
  o.type = "sine";
  o.frequency.value = freq;
  o.connect(g);
  g.connect(ac.destination);
  o.start(now);
  o.stop(now + dur);
}

function playMedium(ac: AudioContext, mag: number): void {
  const now = ac.currentTime;
  const dur = 1.0 + (mag - 4.5) * 0.18; // 1.0 → ~1.45s
  const freq = Math.max(220, 520 - mag * 45);

  const master = ac.createGain();
  master.gain.setValueAtTime(0.0001, now);
  master.gain.exponentialRampToValueAtTime(0.22, now + 0.02);
  master.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  const lp = ac.createBiquadFilter();
  lp.type = "lowpass";
  lp.frequency.setValueAtTime(2200, now);
  lp.frequency.exponentialRampToValueAtTime(Math.max(400, freq * 1.4), now + dur);
  master.connect(lp);
  lp.connect(ac.destination);

  const o1 = ac.createOscillator();
  o1.type = "sine";
  o1.frequency.value = freq;
  const o2 = ac.createOscillator();
  o2.type = "triangle";
  o2.frequency.value = freq * 1.5; // a fifth above
  const g2 = ac.createGain();
  g2.gain.value = 0.25;
  o1.connect(master);
  o2.connect(g2);
  g2.connect(master);
  o1.start(now);
  o2.start(now);
  o1.stop(now + dur);
  o2.stop(now + dur);

  // Sub-bass thud.
  const sub = ac.createOscillator();
  sub.type = "sine";
  sub.frequency.setValueAtTime(90, now);
  sub.frequency.exponentialRampToValueAtTime(45, now + dur);
  const sg = ac.createGain();
  sg.gain.setValueAtTime(0.0001, now);
  sg.gain.exponentialRampToValueAtTime(0.2, now + 0.03);
  sg.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  sub.connect(sg);
  sg.connect(ac.destination);
  sub.start(now);
  sub.stop(now + dur);
}

function playMajor(ac: AudioContext, mag: number): void {
  const now = ac.currentTime;
  const dur = 2.6 + Math.min(mag - 7, 2) * 0.2; // 2.6 → 3.0s
  const out = ac.createGain();
  out.gain.value = 0.9;
  out.connect(ac.destination);

  // 1) Deep sub-bass rumble with a tremolo (the "ground shaking").
  const sub = ac.createOscillator();
  sub.type = "sine";
  sub.frequency.setValueAtTime(62, now);
  sub.frequency.exponentialRampToValueAtTime(32, now + dur);
  const subEnv = ac.createGain();
  subEnv.gain.setValueAtTime(0.0001, now);
  subEnv.gain.exponentialRampToValueAtTime(0.32, now + 0.25);
  subEnv.gain.setValueAtTime(0.32, now + dur * 0.55);
  subEnv.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  const trem = ac.createGain();
  trem.gain.value = 1;
  const lfo = ac.createOscillator();
  lfo.type = "sine";
  lfo.frequency.value = 6.5;
  const lfoAmt = ac.createGain();
  lfoAmt.gain.value = 0.35;
  lfo.connect(lfoAmt);
  lfoAmt.connect(trem.gain);
  sub.connect(subEnv);
  subEnv.connect(trem);
  trem.connect(out);
  sub.start(now);
  sub.stop(now + dur);
  lfo.start(now);
  lfo.stop(now + dur);

  // 2) Filtered-noise rumble layer.
  const n = noise(ac);
  const nf = ac.createBiquadFilter();
  nf.type = "lowpass";
  nf.frequency.setValueAtTime(190, now);
  nf.frequency.linearRampToValueAtTime(90, now + dur);
  const nEnv = ac.createGain();
  nEnv.gain.setValueAtTime(0.0001, now);
  nEnv.gain.exponentialRampToValueAtTime(0.13, now + 0.3);
  nEnv.gain.exponentialRampToValueAtTime(0.0001, now + dur);
  n.connect(nf);
  nf.connect(nEnv);
  nEnv.connect(out);
  n.start(now);
  n.stop(now + dur);

  // 3) Descending two-note alarm motif.
  const tones = [
    { f: 233, t: 0.0 },
    { f: 175, t: 0.5 },
  ];
  for (const { f, t } of tones) {
    const o = ac.createOscillator();
    o.type = "sawtooth";
    o.frequency.value = f;
    const of = ac.createBiquadFilter();
    of.type = "lowpass";
    of.frequency.value = 900;
    const g = ac.createGain();
    g.gain.setValueAtTime(0.0001, now + t);
    g.gain.exponentialRampToValueAtTime(0.14, now + t + 0.04);
    g.gain.exponentialRampToValueAtTime(0.0001, now + t + 0.9);
    o.connect(of);
    of.connect(g);
    g.connect(out);
    o.start(now + t);
    o.stop(now + t + 0.95);
  }
}
