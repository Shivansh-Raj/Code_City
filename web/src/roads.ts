import * as THREE from "three";
import type { Graph } from "../../src/types";
import type { Layout } from "../../src/layout/layout";
import { CYCLE_ROAD, EXT_COLORS, ROAD_COLORS, UNDECLARED_CHIP } from "./palette";

const OVERVIEW_K = 0.4; // unselected connections are drawn faint: the city reads first, the wiring on demand
export interface Connections {
  groups: { roadsProduct: THREE.Group; roadsTests: THREE.Group; roadsAux: THREE.Group; bridgesPrimary: THREE.Group; bridgesStdlib: THREE.Group };
  island: THREE.Group;
  chips: THREE.InstancedMesh;
  chipIds: string[];
  /** Selection focus: ids (district/service/external) whose connections stay bright and get count labels; null = faint overview. */
  focus: (ids: Set<string> | null) => void;
}

interface TrafficItem { p0: THREE.Vector3; c: THREE.Vector3; p1: THREE.Vector3; count: number; speed: number; color: THREE.Color; size: number; alpha: number; from?: string; to?: string; label?: string; mid?: THREE.Vector3; mesh?: THREE.Mesh; baseOpacity?: number; start?: number }

function makeTraffic(items: TrafficItem[], uTime: { value: number }): THREE.Points {
  const K = new Float32Array(items.reduce((s, i) => s + i.count, 0)).fill(0.5);
  const n = items.reduce((s, i) => s + i.count, 0);
  const P0 = new Float32Array(n * 3), C = new Float32Array(n * 3), P1 = new Float32Array(n * 3), TS = new Float32Array(n * 4), COL = new Float32Array(n * 3), POS = new Float32Array(n * 3);
  let k = 0;
  for (const it of items) for (let j = 0; j < it.count; j++, k++) {
    if (j === 0) it.start = k;
    P0.set(it.p0.toArray(), k * 3); C.set(it.c.toArray(), k * 3); P1.set(it.p1.toArray(), k * 3);
    TS.set([j / it.count, it.speed, it.size, it.alpha], k * 4); COL.set([it.color.r, it.color.g, it.color.b], k * 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(POS, 3));
  g.setAttribute("aP0", new THREE.BufferAttribute(P0, 3)); g.setAttribute("aC", new THREE.BufferAttribute(C, 3)); g.setAttribute("aP1", new THREE.BufferAttribute(P1, 3));
  g.setAttribute("aK", new THREE.BufferAttribute(K, 1)); g.setAttribute("aTS", new THREE.BufferAttribute(TS, 4)); g.setAttribute("aCol", new THREE.BufferAttribute(COL, 3));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e5);
  return new THREE.Points(g, new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime },
    vertexShader: `attribute vec3 aP0; attribute vec3 aC; attribute vec3 aP1; attribute float aK; attribute vec4 aTS; attribute vec3 aCol; uniform float uTime; varying vec3 vCol; varying float vA;
      void main(){ float t = fract(aTS.x + uTime * aTS.y); float s = 1.0 - t;
        vec3 p = s*s*aP0 + 2.0*s*t*aC + t*t*aP1; vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_Position = projectionMatrix * mv;
        gl_PointSize = aTS.z * (220.0 / -mv.z); vCol = aCol; vA = aTS.w * aK * sin(3.14159 * t); }`,
    fragmentShader: "varying vec3 vCol; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); if (d > 0.5) discard; gl_FragColor = vec4(vCol * 2.2, vA * (1.0 - d * 2.0)); }",
  }));
}

function label(text: string, color: string, height: number): THREE.Sprite {
  const cv = document.createElement("canvas"); cv.width = 512; cv.height = 96;
  const ctx = cv.getContext("2d")!; ctx.font = "600 50px -apple-system, Segoe UI, sans-serif"; ctx.fillStyle = color; ctx.textAlign = "center"; ctx.textBaseline = "middle";
  { const w = ctx.measureText(text).width; if (w > 440) ctx.font = `600 ${Math.max(14, Math.floor((50 * 440) / w))}px -apple-system, Segoe UI, sans-serif`; } // shrink long text to fit the texture instead of clipping
  ctx.shadowColor = "#000"; ctx.shadowBlur = 8; ctx.fillText(text, 256, 48);
  const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false }));
  spr.scale.set(height * 5.33, height, 1); return spr;
}

/**
 * Roads (district -> district import coupling, exact) and bridges (district -> external, detected or inferred), plus the outer island.
 * Thickness and particle count scale with sqrt(weight / max weight); traffic flows from importer to imported.
 */
export function buildConnections(graph: Graph, layout: Layout, uTime: { value: number }): Connections {
  const W = layout.world;
  const groups = { roadsProduct: new THREE.Group(), roadsTests: new THREE.Group(), roadsAux: new THREE.Group(), bridgesPrimary: new THREE.Group(), bridgesStdlib: new THREE.Group() };
  groups.roadsTests.visible = false; groups.roadsAux.visible = false; groups.bridgesStdlib.visible = false;
  const all: { item: TrafficItem; group: THREE.Group }[] = [];
  const traffic = new Map<THREE.Group, TrafficItem[]>(Object.values(groups).map((g) => [g, []]));
  const tubeMat = (color: string, opacity: number) => new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(1.5), transparent: true, opacity, depthWrite: false });

  const addCurve = (group: THREE.Group, a: THREE.Vector3, b: THREE.Vector3, lift: number, lane: number, radius: number, color: string, opacity: number, count: number, speed: number, size: number, alpha: number, meta: { from: string; to: string; label: string }) => {
    const dx = b.x - a.x, dz = b.z - a.z, len = Math.hypot(dx, dz) || 1;
    const ox = (-dz / len) * lane, oz = (dx / len) * lane;
    const p0 = a.clone().add(new THREE.Vector3(ox, 0, oz)), p1 = b.clone().add(new THREE.Vector3(ox, 0, oz));
    const c = new THREE.Vector3((p0.x + p1.x) / 2, Math.max(a.y, b.y) + lift + len * 0.2, (p0.z + p1.z) / 2);
    const curve = new THREE.QuadraticBezierCurve3(p0, c, p1);
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 28, radius, 6, false), tubeMat(color, opacity * OVERVIEW_K)); group.add(mesh);
    // control point of the *curve* is c; traffic follows the same quadratic
    const item: TrafficItem = { p0, c, p1, count, speed, color: new THREE.Color(color), size, alpha, ...meta, mid: curve.getPoint(0.5), mesh, baseOpacity: opacity };
    traffic.get(group)!.push(item); all.push({ item, group });
  };

  const maxW: Record<string, number> = { product: 1, tests: 1, aux: 1 };
  for (const r of W.roads) maxW[r.cls] = Math.max(maxW[r.cls], r.weight);
  for (const r of W.roads) {
    const a = W.anchors[r.from], b = W.anchors[r.to];
    if (!a || !b) continue;
    const f = Math.sqrt(r.weight / maxW[r.cls]);
    const group = r.cls === "product" ? groups.roadsProduct : r.cls === "tests" ? groups.roadsTests : groups.roadsAux;
    addCurve(group, new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(b.x, b.y, b.z), 5, r.from < r.to ? 0.9 : -0.9,
      0.06 + 0.22 * f, r.cycle ? CYCLE_ROAD : ROAD_COLORS[r.cls], r.cycle ? 0.6 : r.cls === "product" ? 0.42 : 0.28, Math.ceil(2 + 9 * f), 0.10 + 0.10 * f, 1.6 + 1.2 * f, r.cls === "product" ? 0.95 : 0.6, { from: r.from, to: r.to, label: `${r.weight} import${r.weight === 1 ? "" : "s"}` });
  }

  // outer island
  const island = new THREE.Group();
  const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), col = new THREE.Color();
  const names = { system: "RUNTIME SYSTEMS (inferred)", thirdparty: "THIRD-PARTY PACKAGES", stdlib: "STANDARD LIBRARY" };
  for (const isl of W.islands) {
    const plate = new THREE.Mesh(box, new THREE.MeshStandardMaterial({ color: new THREE.Color(EXT_COLORS[isl.group]).multiplyScalar(0.12), roughness: 1 }));
    plate.scale.set(isl.rect.w, 0.3, isl.rect.d); plate.position.set(isl.rect.x + isl.rect.w / 2, 0, isl.rect.z + isl.rect.d / 2); island.add(plate);
    const lb = label(names[isl.group], EXT_COLORS[isl.group], Math.max(0.7, Math.min(2.4, isl.rect.w / (names[isl.group].length * 0.28)))); lb.position.set(isl.rect.x + isl.rect.w / 2, 1.2, isl.rect.z - 1.2); island.add(lb);
  }
  const ids = Object.keys(W.external);
  const chips = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 0.5, metalness: 0.2 }), Math.max(1, ids.length));
  chips.count = ids.length;
  ids.forEach((id, i) => {
    const e = W.external[id];
    m4.compose(new THREE.Vector3(e.rect.x + e.rect.w / 2, 0.3, e.rect.z + e.rect.d / 2), q, new THREE.Vector3(e.rect.w * 0.82, e.h, e.rect.d * 0.82));
    chips.setMatrixAt(i, m4); chips.setColorAt(i, col.set(e.undeclared ? UNDECLARED_CHIP : EXT_COLORS[e.group]).multiplyScalar(e.group === "stdlib" ? 0.5 : e.undeclared ? 1.05 : 0.95));
    if (e.group !== "stdlib" || e.usage >= 12) { const lb = label(e.name, "#e2e8f0", 1.0); lb.position.set(e.rect.x + e.rect.w / 2, e.h + 1.4, e.rect.z + e.rect.d / 2); island.add(lb); }
  });
  island.add(chips);

  // bridges
  const maxB = W.bridges.reduce((m, b) => Math.max(m, b.weight), 1);
  for (const b of W.bridges) {
    const a = W.anchors[b.from], e = W.external[b.to];
    if (!a || !e) continue;
    const f = Math.sqrt(b.weight / maxB);
    const group = b.category === "stdlib" ? groups.bridgesStdlib : groups.bridgesPrimary;
    const inferred = b.confidence === "inferred";
    addCurve(group, new THREE.Vector3(a.x, a.y, a.z), new THREE.Vector3(e.rect.x + e.rect.w / 2, e.h + 0.6, e.rect.z + e.rect.d / 2), 3, 0,
      0.05 + 0.18 * f, EXT_COLORS[b.category], inferred ? 0.22 : 0.4, Math.ceil(1 + 4 * f), 0.07 + 0.06 * f, 1.2 + 0.8 * f, inferred ? 0.55 : 0.85, { from: b.from, to: b.to, label: `${b.weight} use${b.weight === 1 ? "" : "s"}${inferred ? " (inferred)" : ""}` });
  }
  const pts = new Map<THREE.Group, THREE.Points>();
  for (const [g, items] of traffic) if (items.length) { const p = makeTraffic(items, uTime); pts.set(g, p); g.add(p); }
  const labels: THREE.Sprite[] = [];
  const focus = (ids: Set<string> | null) => {
    for (const l of labels.splice(0)) { island.remove(l); (l.material as THREE.SpriteMaterial).map?.dispose(); l.material.dispose(); }
    const touched: TrafficItem[] = [];
    for (const { item, group } of all) {
      const hit = !!ids && (ids.has(item.from!) || ids.has(item.to!));
      const k = !ids ? OVERVIEW_K : hit ? 1.9 : 0.08;
      (item.mesh!.material as THREE.MeshBasicMaterial).opacity = Math.min(0.95, item.baseOpacity! * k);
      const aK = pts.get(group)?.geometry.getAttribute("aK") as THREE.BufferAttribute | undefined;
      if (aK && item.start !== undefined) { for (let j = 0; j < item.count; j++) aK.setX(item.start + j, !ids ? 0.5 : hit ? 1.3 : 0.05); aK.needsUpdate = true; }
      if (hit) touched.push(item);
    }
    // count labels on the strongest connections of the selection
    for (const it of touched.sort((a, z) => z.count - a.count).slice(0, 10)) {
      const lb = label(it.label!, "#e2e8f0", Math.max(0.9, Math.max(W.bounds.w, W.bounds.d) * 0.014)); lb.position.copy(it.mid!).add(new THREE.Vector3(0, 0.8, 0)); island.add(lb); labels.push(lb);
    }
  };
  focus(null);
  return { groups, island, chips, chipIds: ids, focus };
}
