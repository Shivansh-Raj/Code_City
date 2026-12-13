import * as THREE from "three";
import type { Hop } from "../../src/trace";

/**
 * Request-trace player: a glowing pulse hops building to building along the recorded call sites of one entry point.
 * Exact hops are solid cyan arcs, inferred hops dashed violet, external hops end on the island chip, unknown hops are
 * short dashed stubs that fade into a "?" (the callee cannot be found statically, so no destination is drawn).
 */
export interface TracerDeps {
  scene: THREE.Scene;
  /** world position of the top of a building (file id) or of an external chip; null when it is not drawn */
  pointOf: (id: string) => THREE.Vector3 | null;
  span: number; // world span, to scale the pulse
  setSpotlight: (ids: Set<string> | null) => void;
  follow: (p: THREE.Vector3) => void;
  calm: () => boolean;
}
export interface TracerState { index: number; playing: boolean; speed: number; total: number }

const COLOR = { exact: "#67e8f9", inferred: "#c4b5fd", unknown: "#e2e8f0", external: "#a78bfa" } as const;

function textSprite(text: string, color: string, h: number): THREE.Sprite {
  const cv = document.createElement("canvas"); cv.width = 768; cv.height = 96;
  const c = cv.getContext("2d")!; c.font = "600 40px ui-monospace, Menlo, monospace"; c.textAlign = "center"; c.textBaseline = "middle";
  const w = c.measureText(text).width; if (w > 720) c.font = `600 ${Math.max(16, Math.floor((40 * 720) / w))}px ui-monospace, Menlo, monospace`;
  c.shadowColor = "#000"; c.shadowBlur = 10; c.fillStyle = color; c.fillText(text, 384, 48);
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false, depthTest: false }));
  spr.scale.set(h * 8, h, 1); spr.renderOrder = 20; return spr;
}

export function createTracer(deps: TracerDeps) {
  const group = new THREE.Group(); group.visible = false; deps.scene.add(group);
  const r = Math.max(0.45, deps.span * 0.0045);
  const pulse = new THREE.Mesh(new THREE.SphereGeometry(r, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color("#ffffff").multiplyScalar(2.2) }));
  const halo = new THREE.Mesh(new THREE.SphereGeometry(r * 2.4, 16, 12), new THREE.MeshBasicMaterial({ color: new THREE.Color("#67e8f9"), transparent: true, opacity: 0.28, depthWrite: false }));
  pulse.add(halo); group.add(pulse);
  const ring = new THREE.Mesh(new THREE.RingGeometry(r * 1.6, r * 2.1, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color("#67e8f9").multiplyScalar(1.6), transparent: true, opacity: 0, side: THREE.DoubleSide, depthWrite: false }));
  ring.rotation.x = -Math.PI / 2; group.add(ring);
  let tag: THREE.Sprite | null = null;

  let hops: Hop[] = [], curves: (THREE.Curve<THREE.Vector3> | null)[] = [], arcs: THREE.Object3D[] = [], marks: THREE.Object3D[] = [];
  const st: TracerState = { index: -1, playing: false, speed: 1, total: 0 };
  let t = 0, holdUntil = 0, listeners: (() => void)[] = [];
  const emit = () => listeners.forEach((f) => f());

  const clearObjs = () => { for (const o of [...arcs, ...marks]) { group.remove(o); (o as THREE.Mesh).geometry?.dispose?.(); const m = (o as THREE.Mesh).material as THREE.Material | undefined; m?.dispose?.(); } arcs = []; marks = []; };

  /** Arc between two points (or a small loop when both ends are the same building). */
  const curveFor = (a: THREE.Vector3, b: THREE.Vector3, same: boolean): THREE.Curve<THREE.Vector3> => {
    if (same) {
      const top = a.clone().add(new THREE.Vector3(0, r * 0.4, 0)), loop = Math.max(1.6, r * 4);
      return new THREE.CubicBezierCurve3(top, top.clone().add(new THREE.Vector3(loop, loop * 1.3, 0)), top.clone().add(new THREE.Vector3(-loop, loop * 1.3, 0)), top.clone());
    }
    const len = a.distanceTo(b), mid = a.clone().lerp(b, 0.5); mid.y = Math.max(a.y, b.y) + 2 + len * 0.25;
    return new THREE.QuadraticBezierCurve3(a.clone(), mid, b.clone());
  };

  const build = () => {
    clearObjs(); curves = [];
    hops.forEach((h, i) => {
      const a = deps.pointOf(h.fromFile);
      const bId = h.kind === "external" ? h.ext : h.to ? h.toFile : null;
      const b = bId ? deps.pointOf(bId) : null;
      if (!a) { curves.push(null); return; }
      let curve: THREE.Curve<THREE.Vector3>;
      if (h.kind === "unknown" || (!b && h.kind !== "exact" && h.kind !== "inferred")) { // dead end: a short stub that rises and fades into "?"
        curve = new THREE.QuadraticBezierCurve3(a.clone(), a.clone().add(new THREE.Vector3(r * 3, r * 5, 0)), a.clone().add(new THREE.Vector3(r * 6, r * 9, 0)));
      } else if (!b) { curves.push(null); return; } else curve = curveFor(a, b, h.fromFile === h.toFile);
      curves.push(curve);
      const color = h.kind === "unknown" ? COLOR.unknown : h.kind === "external" ? COLOR.external : h.kind === "inferred" ? COLOR.inferred : COLOR.exact;
      const pts = curve.getPoints(48);
      const g = new THREE.BufferGeometry().setFromPoints(pts);
      const dashed = h.kind !== "exact";
      const mat = dashed
        ? new THREE.LineDashedMaterial({ color: new THREE.Color(color).multiplyScalar(1.5), dashSize: h.kind === "unknown" ? r * 0.7 : r * 1.4, gapSize: h.kind === "unknown" ? r * 0.7 : r * 0.9, transparent: true, opacity: 0.0 })
        : new THREE.LineBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.5), transparent: true, opacity: 0.0 });
      const line: THREE.Object3D = dashed ? new THREE.Line(g, mat) : new THREE.Mesh(new THREE.TubeGeometry(curve, 40, r * 0.16, 5, false), new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.6), transparent: true, opacity: 0, depthWrite: false }));
      if (dashed) (line as THREE.Line).computeLineDistances();
      line.userData = { i, mat: dashed ? mat : (line as THREE.Mesh).material }; group.add(line); arcs.push(line);
      if (h.kind === "unknown") { const q = textSprite("?", COLOR.unknown, r * 3); q.position.copy(pts[pts.length - 1]).add(new THREE.Vector3(0, r * 1.5, 0)); q.userData = { i }; q.visible = false; group.add(q); marks.push(q); }
    });
  };

  const refreshVisibility = () => {
    for (const o of arcs) { const i = o.userData.i as number; (o.userData.mat as THREE.Material).opacity = i < st.index ? 0.8 : i === st.index ? 0.95 : 0.0; }
    for (const o of marks) o.visible = (o.userData.i as number) <= st.index;
  };

  const place = (i: number, k: number) => {
    const h = hops[i], cv = curves[i];
    const from = deps.pointOf(h.fromFile);
    const p = cv ? cv.getPoint(Math.min(1, Math.max(0, k))) : from ?? new THREE.Vector3();
    pulse.position.copy(p);
    const col = h.kind === "unknown" ? COLOR.unknown : h.kind === "external" ? COLOR.external : h.kind === "inferred" ? COLOR.inferred : COLOR.exact;
    (halo.material as THREE.MeshBasicMaterial).color.set(col);
    pulse.scale.setScalar(h.kind === "unknown" ? Math.max(0.2, 1 - k * 0.8) : 1);
    if (tag) tag.position.copy(p).add(new THREE.Vector3(0, r * 3.2, 0));
    deps.follow(p);
  };

  const setTag = (i: number) => {
    if (tag) { group.remove(tag); (tag.material as THREE.SpriteMaterial).map?.dispose(); tag.material.dispose(); tag = null; }
    if (i < 0 || !hops[i]) return;
    const h = hops[i];
    tag = textSprite(`${h.fromFile.split("/").pop()}:${h.line}  ${h.name}${h.kind === "unknown" ? "  (unknown)" : h.kind === "inferred" ? "  (inferred)" : ""}`, "#f1f5f9", r * 2.4);
    group.add(tag);
  };

  const flash = (i: number) => {
    const h = hops[i], bId = h.kind === "external" ? h.ext : h.toFile, p = bId ? deps.pointOf(bId) : null;
    if (p && h.kind !== "unknown") { ring.position.copy(p); (ring.material as THREE.MeshBasicMaterial).opacity = 0.9; ring.scale.setScalar(1); ring.userData.life = 1; }
  };

  const goto = (i: number, fraction = 0) => {
    st.index = Math.max(-1, Math.min(hops.length - 1, i)); t = fraction;
    refreshVisibility(); setTag(st.index); if (st.index >= 0) place(st.index, fraction); emit();
  };

  const advance = () => { // current hop finished: land, then move on
    if (st.index >= 0) { place(st.index, 1); flash(st.index); }
    if (st.index + 1 >= hops.length) { st.playing = false; emit(); return; }
    goto(st.index + 1, 0);
  };

  return {
    state: st,
    onChange(f: () => void) { listeners.push(f); },
    hops: () => hops,
    show(next: Hop[]) {
      hops = next; st.total = next.length; st.playing = false; group.visible = next.length > 0; build();
      const ids = new Set<string>(); for (const h of next) { ids.add(h.fromFile); if (h.toFile) ids.add(h.toFile); if (h.ext) ids.add(h.ext); }
      deps.setSpotlight(next.length ? ids : null);
      goto(-1); if (next.length) goto(0, 0);
    },
    clear() { hops = []; st.total = 0; st.playing = false; st.index = -1; group.visible = false; clearObjs(); setTag(-1); deps.setSpotlight(null); emit(); },
    play() { if (!hops.length) return; if (st.index >= hops.length - 1 && t >= 1) goto(0, 0); st.playing = true; emit(); },
    pause() { st.playing = false; emit(); },
    toggle() { st.playing ? this.pause() : this.play(); },
    step(d: number) { st.playing = false; const i = Math.max(0, Math.min(hops.length - 1, st.index + d)); goto(i, 1); flash(i); },
    seek(i: number) { st.playing = false; goto(i, 1); },
    restart() { goto(0, 0); st.playing = true; emit(); },
    setSpeed(v: number) { st.speed = v; emit(); },
    /** per-frame: dt in seconds */
    update(dt: number) {
      if (!group.visible) return;
      const m = ring.material as THREE.MeshBasicMaterial;
      if (ring.userData.life > 0) { ring.userData.life = Math.max(0, ring.userData.life - dt * 1.6); ring.scale.setScalar(1 + (1 - ring.userData.life) * 3.2); m.opacity = ring.userData.life * 0.85; }
      if (!st.playing || st.index < 0) return;
      const dur = deps.calm() ? 0.5 / st.speed : 1.0 / st.speed;
      t += dt / dur;
      if (t >= 1) { advance(); return; }
      place(st.index, deps.calm() ? 1 : t);
    },
  };
}
export type Tracer = ReturnType<typeof createTracer>;
