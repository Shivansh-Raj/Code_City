import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Graph, GraphNode } from "../../src/types";
import type { Layout, LayoutEntry } from "../../src/layout/layout";
import type { LiveUpdate } from "../../src/live/live";
import { applyGraphDiff } from "../../src/live/diff";
import { EXT_COLORS, SERVICE_HUES, nodeColor, zoneColors, riskPalette, setColorBlindSafe } from "./palette";
import { makeBuildingMaterial, windowGrid } from "./buildingMaterial";
import { makeComposer, makeMotes, makeSky } from "./effects";
import { buildConnections } from "./roads";
import { buildTour } from "../../src/tour";
import { makeBeacons, makeDamage, type Beacon, type Emitter } from "./damage";
import { createTracer } from "./tracer";
import { blastRadius } from "../../src/blast";
import { initFilters, initMinimap, initSearch, initTop10, initDeps, initApi, initSecrets, initInfra, initEnv, initData, initDocs, initQuality, initPeople, initTrace, renderDetail, type ColorMode, type Filter, type UiCtx } from "./ui";

const OWNER_COLORS = ["#38bdf8", "#34d399", "#c084fc", "#f472b6", "#818cf8", "#2dd4bf", "#a3e635", "#22d3ee"]; // no amber/red: reserved for risk
const LANG_COLORS: Record<string, string> = { python: "#60a5fa", sql: "#c084fc", shell: "#34d399", swift: "#f472b6", typescript: "#22d3ee", javascript: "#a3e635" };
const hashStr = (s: string) => { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const setProgress = (p: number, msg: string) => { $("prog").style.width = `${p * 100}%`; $("loadmsg").textContent = msg; };

async function main() {
  setProgress(0.1, "fetching graph");
  const S = (window as any).__STATIC as { graph: Graph; layout: Layout } | undefined; // set by `code-city export`
  const [graph, layout] = S ? [S.graph, S.layout] : await Promise.all([
    fetch("/api/graph").then((r) => r.json() as Promise<Graph>),
    fetch("/api/layout").then((r) => r.json() as Promise<Layout>),
  ]);
  setProgress(0.5, "building city");
  await new Promise((r) => setTimeout(r, 30)); // let the progress bar paint
  // view toggle: ?view=service switches to one-building-per-service (default for repos with >= 20 services, otherwise file-level)
  const q = new URLSearchParams(location.search).get("view");
  const view = (q ?? graph.meta.defaultView) === "service" && layout.serviceView ? "service" : "file";
  const L: Layout = view === "service" ? { ...layout, ...layout.serviceView!, view: "service" as any } : layout;
  const G: Graph = view === "service" ? { ...graph, nodes: [...graph.nodes, ...layout.serviceView!.nodes] } : graph;
  (window as any).__view = view;
  const city = buildCity(G, L);
  setProgress(1, "ready");
  setTimeout(() => { $("loading").style.opacity = "0"; setTimeout(() => $("loading").remove(), 700); }, 150);
  (window as any).__city = { ready: true, stats: city.stats };
}

function buildCity(graph: Graph, layout: Layout) {
  const canvas = $<HTMLCanvasElement>("c");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new THREE.Scene();
  scene.fog = new THREE.FogExp2("#1a1f42", 0.0030);
  const hemi0 = new THREE.HemisphereLight("#7f9bff", "#101830", 1.25);
  const camera = new THREE.PerspectiveCamera(48, 1, 0.5, 4000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.08; controls.maxPolarAngle = Math.PI * 0.48;
  const uTime = { value: 0 };

  scene.add(hemi0);
  const sun = new THREE.DirectionalLight("#b9c7ff", 1.3); sun.position.set(-60, 120, 40); scene.add(sun);

  const colors = zoneColors(graph);
  let nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const city = layout.bounds, world = layout.world.bounds;
  const wcx = world.x + world.w / 2, wcz = world.z + world.d / 2, span = Math.max(world.w, world.d);
  const skyObj = makeSky(span * 6); scene.add(skyObj);
  // mood = lighting only (sky, fog, ambient); building colors, risk colors and windows are untouched, so nothing about the data changes
  const MOODS: Record<string, { top: string; mid: string; hor: string; fog: string; hemi: string; hemiG: string; hi: number }> = {
    night: { top: "#03050f", mid: "#080d21", hor: "#1a1f42", fog: "#1a1f42", hemi: "#7f9bff", hemiG: "#101830", hi: 1.25 },
    dusk: { top: "#0b1038", mid: "#3a2a5c", hor: "#c4607a", fog: "#4a3a66", hemi: "#b99cff", hemiG: "#1d1838", hi: 1.45 },
    dawn: { top: "#1b2e5c", mid: "#5b7bb0", hor: "#f0b090", fog: "#6c7fa8", hemi: "#cfe0ff", hemiG: "#26304f", hi: 1.6 },
  };
  const setMood = (name: string) => {
    const m = MOODS[name] ?? MOODS.night, u = skyObj.userData.sky;
    u.uTop.value.set(m.top); u.uMid.value.set(m.mid); u.uHor.value.set(m.hor);
    (scene.fog as THREE.FogExp2).color.set(m.fog); hemi0.color.set(m.hemi); hemi0.groundColor.set(m.hemiG); hemi0.intensity = m.hi;
    (document.body.dataset as DOMStringMap).mood = name;
  };
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(span * 14, span * 14), new THREE.MeshStandardMaterial({ color: "#070b18", roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(wcx, -0.02, wcz); scene.add(ground);
  const grid = new THREE.GridHelper(span * 14, 140, "#152445", "#0d1730"); grid.position.set(wcx, -0.01, wcz); scene.add(grid);

  const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0);
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  const sm = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const isServiceView = (layout as any).view === "service";
  const disposeGroup = (g: THREE.Object3D) => {
    g.traverse((o: any) => { if (o.geometry && o.geometry !== box) o.geometry.dispose(); const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : []; for (const mt of mats) { mt.map?.dispose?.(); mt.dispose?.(); } });
    g.clear();
  };

  // ---- issues per file (damage) ---------------------------------------------------------
  let issueScore = new Map<string, number>();
  const computeIssueScore = () => {
    const m = new Map<string, number>();
    for (const is of graph.issues) {
      if (is.source === "todo") continue; // debt markers feed risk, not visible damage
      const n = nodeById.get(is.nodeId);
      const fileId = n?.kind === "function" ? n.parent! : is.nodeId;
      m.set(fileId, (m.get(fileId) ?? 0) + is.severity);
    }
    if (isServiceView) for (const [fid, v] of [...m]) { const sv = nodeById.get(fid)?.service; if (sv) m.set(`service:${sv}`, (m.get(`service:${sv}`) ?? 0) + v); }
    issueScore = m;
  };
  computeIssueScore();

  // ---- modes / filters -------------------------------------------------------------------
  let heightMode: "sloc" | "complexity" = "sloc";
  let colorMode: ColorMode = "zone";
  let ghostOn = false; // ghost mode: product files nothing imports (orphans) or that hold never-referenced names fade to ghosts
  let spotlight: Set<string> | null = null; // request trace: only these ids stay lit
  let filter: Filter = { lang: "", risk: "all", recent: 0, author: "" };
  const refTime = () => graph.meta.git?.refTime ?? 0;
  const maxChurn = () => graph.nodes.reduce((m, n) => Math.max(m, n.metrics.churn30d ?? 0), 1);
  const passes = (n: GraphNode) => {
    if (filter.lang && n.lang !== filter.lang) return false;
    if (filter.risk !== "all" && (n.risk?.score ?? 0) < graph.meta.risk!.bands[filter.risk]) return false;
    if (filter.recent && !(n.metrics.lastCommit && Date.parse(String(n.metrics.lastCommit)) / 1000 >= refTime() - filter.recent * 86400)) return false;
    if (filter.author && !n.owners?.some((o) => o.name === filter.author)) return false;
    return true;
  };
  let churnMax = maxChurn();
  const colorOf = (n: GraphNode): string => {
    if (colorMode === "owner") return n.owners?.[0] ? OWNER_COLORS[hashStr(n.owners[0].name) % OWNER_COLORS.length] : "#475569";
    if (colorMode === "churn") return "#" + new THREE.Color("#25406e").lerp(new THREE.Color("#ff4fd8"), Math.pow((n.metrics.churn30d ?? 0) / churnMax, 0.7)).getHexString();
    if (colorMode === "hotspot") return "#" + new THREE.Color("#1d2a50").lerp(new THREE.Color("#ff4fd8"), Math.min(1, Math.pow(n.metrics.hotspot ?? 0, 0.55) * 1.2)).getHexString();
    if (colorMode === "structure") {
      const m = n.metrics;
      if (m.cycle) return "#ff4fd8"; if ((m.dupLines ?? 0) >= 10) return "#9b6bff"; if (m.orphan) return "#c8d0e0";
      if ((m.fanIn ?? 0) + (m.fanOut ?? 0) >= 12) return "#2ee6d6";
      return n.role === "product" ? "#2a3f6e" : "#222c46";
    }
    if (colorMode === "changed") return n.metrics.changed === 2 ? "#7dff6b" : n.metrics.changed === 1 ? "#22d3ee" : n.role === "product" ? "#1f2d52" : "#192238";
    if (colorMode === "language") return LANG_COLORS[n.lang ?? ""] ?? "#94a3b8";
    return nodeColor(n, graph, colors);
  };

  // ---- buildings: instance "slots" (stable index per building; live updates add / retire slots) ---------------
  interface Slot { idx: number; id: string | null; node: GraphNode; e: LayoutEntry; curH: number; risk: number; tgtRisk: number; flash: number; dying: boolean }
  const slots: Slot[] = [], slotById = new Map<string, Slot>(), freeSlots: number[] = [];
  const CAP = Object.values(layout.entries).filter((e) => e.kind === "building").length + 512;
  const { material: bMat, uniforms: bU } = makeBuildingMaterial();
  const bGeo = box.clone();
  const aInfo = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 4), 4), aDmg = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 2), 2);
  const aGrid = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3), aDim = new THREE.InstancedBufferAttribute(new Float32Array(CAP * 3), 3);
  bGeo.setAttribute("aInfo", aInfo); bGeo.setAttribute("aDmg", aDmg); bGeo.setAttribute("aGrid", aGrid); bGeo.setAttribute("aDim", aDim);
  const buildings = new THREE.InstancedMesh(bGeo, bMat, CAP);
  buildings.setColorAt(0, new THREE.Color("#ffffff")); // allocate instanceColor even for an empty city, else the shader lacks vColor and fails to compile
  buildings.count = 0; buildings.frustumCulled = false; // instances come and go
  const heightOf = (e: LayoutEntry) => (heightMode === "sloc" ? e.h : e.hComplexity) ?? 1;
  const addSlot = (id: string, e: LayoutEntry, spawn: boolean): Slot => {
    const n = nodeById.get(id)!, r = (n.risk?.score ?? 0) / 100;
    const idx = freeSlots.pop() ?? slots.length;
    const s: Slot = { idx, id, node: n, e, curH: spawn ? 0.02 : heightOf(e), risk: spawn ? 0 : r, tgtRisk: r, flash: spawn ? 1 : 0, dying: false };
    slots[idx] = s; slotById.set(id, s); buildings.count = Math.max(buildings.count, idx + 1);
    return s;
  };
  for (const [id, e] of Object.entries(layout.entries)) if (e.kind === "building" && nodeById.has(id)) addSlot(id, e, false);

  const edgeGeo = new THREE.BufferGeometry();
  scene.add(new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85 })));
  scene.add(buildings);
  let edgePos: number[] = [], edgeCol: number[] = [];
  const ec = new THREE.Color();
  const pushEdges = (x: number, y: number, z: number, w: number, h: number, d: number, col: THREE.Color) => {
    const X = [x, x + w], Y = [y, y + h], Z = [z, z + d];
    const seg = (a: number[], b: number[]) => { edgePos.push(...a, ...b); edgeCol.push(col.r, col.g, col.b, col.r, col.g, col.b); };
    for (const yy of Y) { seg([X[0], yy, Z[0]], [X[1], yy, Z[0]]); seg([X[1], yy, Z[0]], [X[1], yy, Z[1]]); seg([X[1], yy, Z[1]], [X[0], yy, Z[1]]); seg([X[0], yy, Z[1]], [X[0], yy, Z[0]]); }
    for (const xx of X) for (const zz of Z) seg([xx, Y[0], zz], [xx, Y[1], zz]);
  };

  let emitters: Emitter[] = [], beacons: Beacon[] = [];
  /** Write every slot's instance data. `full` also recomputes damage emitters and beacons (skipped during per-frame animation). */
  const placeBuildings = (full = true) => {
    if (full) { emitters = []; beacons = []; }
    const bands = graph.meta.risk!.bands;
    for (const s of slots) {
      const i = s.idx;
      if (s.id === null) { m4.makeScale(0, 0, 0); buildings.setMatrixAt(i, m4); continue; }
      const n = s.node, h = Math.max(0.02, s.curH), { x, z, w, d } = s.e.rect;
      m4.compose(new THREE.Vector3(x + w / 2, 0.1, z + d / 2), q, new THREE.Vector3(w, h, d));
      buildings.setMatrixAt(i, m4);
      const base = colorOf(n), on = passes(n) && (!spotlight || spotlight.has(s.id!));
      const ghost = ghostOn && on && n.role === "product" && !!(n.metrics.orphan || n.metrics.dead || n.metrics.deadFns);
      c.set(base).multiplyScalar((0.62 + Math.min(0.4, h / 60)) * (on ? 1 : 0.14) * (ghost ? 0.45 : ghostOn && on && n.role === "product" ? 1.15 : 1)); buildings.setColorAt(i, c);
      const risk = on ? s.risk : 0, dmg = on && !s.dying ? issueScore.get(s.id) ?? 0 : 0;
      const grid = windowGrid(w, h, d, on ? n.metrics.functions ?? 0 : 0);
      aInfo.setXYZW(i, ghost ? grid.pLit * 0.3 : grid.pLit, risk, ((i * 2654435761) >>> 0) / 4294967296, s.flash);
      aDmg.setXY(i, Math.min(0.6, dmg / 14), Math.min(0.4, dmg / 20));
      aGrid.setXYZ(i, grid.colsX, grid.colsZ, grid.floors);
      aDim.setXYZ(i, w, h, d);
      ec.set(base).lerp(new THREE.Color("#ffffff"), 0.4).multiplyScalar(on ? 1.1 : 0.25);
      // risk tint on the neon outline: watch = faint amber, high = strong amber, critical = red (amber/red are reserved for risk)
      if (risk * 100 >= bands.critical) ec.lerp(new THREE.Color(riskPalette.edge.critical), 0.95).multiplyScalar(1.6);
      else if (risk * 100 >= bands.high) ec.lerp(new THREE.Color(riskPalette.edge.high), 0.9).multiplyScalar(1.5);
      else if (risk * 100 >= bands.watch) ec.lerp(new THREE.Color(riskPalette.edge.watch), 0.35);
      if (s.flash < -0.02) ec.lerp(new THREE.Color("#ff2a1a"), -s.flash);
      pushEdges(x, 0.1, z, w, h, d, ec);
      if (full && !s.dying) {
        if (dmg >= 3) emitters.push({ x: x + w / 2, y: 0.1 + h, z: z + d / 2, sev: dmg });
        if (risk >= bands.high / 100 && n.role === "product") beacons.push({ x: x + w / 2, y: 0.1 + h, z: z + d / 2, risk });
      }
    }
    for (const a of [aInfo, aDmg, aGrid, aDim]) a.needsUpdate = true;
    buildings.instanceMatrix.needsUpdate = true; if (buildings.instanceColor) buildings.instanceColor.needsUpdate = true;
    edgeGeo.setAttribute("position", new THREE.Float32BufferAttribute(edgePos, 3)); edgeGeo.setAttribute("color", new THREE.Float32BufferAttribute(edgeCol, 3));
    edgePos = []; edgeCol = [];
  };
  placeBuildings();

  /** Per-frame animation: buildings rise to their height, crumble when deleted, shift risk glow, flash on change. */
  let animTick = 0;
  const stepAnim = (dt: number) => {
    let animating = false;
    for (const s of slots) {
      if (s.id === null) continue;
      if (s.dying) {
        s.curH = Math.max(0, s.curH - dt * (3 + s.curH * 1.6)); animating = true;
        if (s.curH <= 0.05) { slotById.delete(s.id); s.id = null; freeSlots.push(s.idx); }
        continue;
      }
      const tgt = heightOf(s.e);
      if (Math.abs(tgt - s.curH) > 0.01) { s.curH += (tgt - s.curH) * Math.min(1, dt * (s.curH < tgt ? 2.2 : 3)); animating = true; }
      if (Math.abs(s.tgtRisk - s.risk) > 0.002) { s.risk += (s.tgtRisk - s.risk) * Math.min(1, dt * 2.5); animating = true; }
      if (Math.abs(s.flash) > 0.02) { s.flash *= Math.exp(-dt * 1.3); animating = true; } else s.flash = 0;
    }
    // big cities: rewriting every instance + outline is O(N); animate at half rate above 2000 buildings
    if (animating && (slots.length < 2000 || (animTick++ & 1) === 0)) placeBuildings(false);
  };

  // ---- damage + beacons + ambience ------------------------------------------------------------
  let damage = makeDamage(emitters, uTime);
  let beacon = makeBeacons(beacons, uTime);
  const fx = new THREE.Group(); fx.add(damage.smoke, damage.sparks, beacon); scene.add(fx);
  const rebuildFx = () => { fx.remove(damage.smoke, damage.sparks, beacon); damage.smoke.geometry.dispose(); damage.sparks.geometry.dispose(); beacon.geometry.dispose(); damage = makeDamage(emitters, uTime); beacon = makeBeacons(beacons, uTime); fx.add(damage.smoke, damage.sparks, beacon); };
  const motes = makeMotes({ x: city.x, z: city.z, w: city.w, d: city.d }, uTime); scene.add(motes);

  // ---- gates: a glowing ring on every building that exposes an HTTP/WebSocket route (from file:line evidence) -------------
  const gateGroup = new THREE.Group(); scene.add(gateGroup);
  const gateGeo = new THREE.TorusGeometry(1, 0.09, 8, 48), gateMat = new THREE.MeshBasicMaterial({ color: new THREE.Color("#3dffb0").multiplyScalar(2.2), toneMapped: false });
  const rebuildGates = () => {
    gateGroup.clear();
    const files = new Set((graph.meta.api ?? []).filter((e) => e.dir === "in" && (e.kind === "http" || e.kind === "ws")).map((e) => e.file));
    const list = [...files].map((f) => slotById.get(f)).filter((s): s is Slot => !!s && !s.dying);
    if (!list.length) return;
    const im = new THREE.InstancedMesh(gateGeo, gateMat, list.length);
    const flat = new THREE.Quaternion().setFromEuler(new THREE.Euler(Math.PI / 2, 0, 0));
    list.forEach((s, i) => { const { x, z, w, d } = s.e.rect, r = Math.max(1.0, Math.min(w, d) * 0.62); m4.compose(new THREE.Vector3(x + w / 2, 0.1 + heightOf(s.e) + 0.6, z + d / 2), flat, new THREE.Vector3(r, r, r)); im.setMatrixAt(i, m4); });
    gateGroup.add(im);
  };

  // ---- districts, archive lots, labels (rebuilt when a live update adds or removes a district) -------------------
  const districtGroup = new THREE.Group(); scene.add(districtGroup);
  let districts: [string, LayoutEntry][] = [];
  let archiveVisible = false;
  const labels: THREE.Sprite[] = [];
  const label = (text: string, x: number, z: number, height: number, color: string, y0: number) => {
    const cv = document.createElement("canvas"); cv.width = 512; cv.height = 96;
    const cx = cv.getContext("2d")!; cx.font = "600 52px -apple-system, Segoe UI, sans-serif"; cx.fillStyle = color; cx.textAlign = "center"; cx.textBaseline = "middle";
    { const w = cx.measureText(text).width; if (w > 440) cx.font = `600 ${Math.max(14, Math.floor((52 * 440) / w))}px -apple-system, Segoe UI, sans-serif`; }
    cx.shadowColor = "#000"; cx.shadowBlur = 8; cx.fillText(text, 256, 48);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false }));
    spr.scale.set(height * 5.33, height, 1); spr.position.set(x, y0 + height * 0.8 + 1, z); spr.userData.chars = text.length; spr.userData.keep = 1; spr.userData.vis = 1; districtGroup.add(spr); labels.push(spr);
  };
  const maxH = (id: string) => { let h = 0; for (const s of slots) { if (s.id === null) continue; const p = s.node.path; if (p.startsWith(id + "/") || p === id) h = Math.max(h, heightOf(s.e)); } return h; };
  const rebuildDistricts = () => {
    disposeGroup(districtGroup); labels.length = 0;
    districts = Object.entries(layout.entries).filter(([, e]) => e.kind === "zone" || e.kind === "district");
    const plates = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 0.95 }), Math.max(1, districts.length));
    plates.count = districts.length;
    const lines: number[] = [], lineCols: number[] = [];
    districts.forEach(([id, e], i) => {
      const zone = id.split("/")[0];
      c.set(colors.get(zone) ?? "#64748b").multiplyScalar(e.kind === "zone" ? 0.16 : 0.1 + 0.012 * e.depth);
      const h = 0.05 + 0.03 * e.depth;
      m4.compose(new THREE.Vector3(e.rect.x + e.rect.w / 2, 0, e.rect.z + e.rect.d / 2), q, new THREE.Vector3(e.rect.w, h, e.rect.d));
      plates.setMatrixAt(i, m4); plates.setColorAt(i, c);
      const y = h + 0.02, { x, z, w, d } = e.rect;
      const lc = new THREE.Color(colors.get(zone) ?? "#64748b").multiplyScalar(e.kind === "zone" ? 1.3 : 0.6);
      for (const [ax, az, bx, bz] of [[x, z, x + w, z], [x + w, z, x + w, z + d], [x + w, z + d, x, z + d], [x, z + d, x, z]]) {
        lines.push(ax, y, az, bx, y, bz); lineCols.push(lc.r, lc.g, lc.b, lc.r, lc.g, lc.b);
      }
    });
    districtGroup.add(plates);
    const lg = new THREE.BufferGeometry();
    lg.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3)); lg.setAttribute("color", new THREE.Float32BufferAttribute(lineCols, 3));
    districtGroup.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true })));
    // infrastructure and data definition files (compose, Dockerfile, CI, k8s, terraform, make, SQL migrations, schemas) stay visible as teal lots
    // archive lots are aggregated per directory ("archive:<dir>"); a lot holding an infra/schema file is drawn teal and always visible
    const dirOf = (f: string) => (f.includes("/") ? f.slice(0, f.lastIndexOf("/")) : ".");
    const infraIds = new Set<string>([...(graph.meta.infra ?? []).map((i) => i.file), ...(graph.meta.api ?? []).filter((a) => a.kind === "rpc" && layout.entries[`archive:${dirOf(a.file)}`]).map((a) => a.file)].map((f) => `archive:${dirOf(f)}`));
    const infraEntries = Object.entries(layout.entries).filter(([id, e]) => e.kind === "archive" && infraIds.has(id));
    if (infraEntries.length) {
      const im = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 0.8, color: "#2dd4bf", emissive: "#0d5c52", emissiveIntensity: 0.6 }), infraEntries.length);
      infraEntries.forEach(([, e], i) => { m4.compose(new THREE.Vector3(e.rect.x + e.rect.w / 2, 0.15, e.rect.z + e.rect.d / 2), q, new THREE.Vector3(e.rect.w, 0.45, e.rect.d)); im.setMatrixAt(i, m4); });
      im.name = "infra"; districtGroup.add(im);
      for (const [id, e] of infraEntries.slice(0, 14)) label(id.replace(/^archive:/, "").split("/").pop()! === "." ? "(root) infra" : id.replace(/^archive:/, "").split("/").pop()! + " infra", e.rect.x + e.rect.w / 2, e.rect.z + e.rect.d / 2, Math.max(0.9, span * 0.007), "#99f6e4", 0.4);
    }
    const aEntries = Object.entries(layout.entries).filter(([id, e]) => e.kind === "archive" && !infraIds.has(id));
    const archive = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 1, color: "#475569" }), Math.max(1, aEntries.length));
    archive.count = aEntries.length; archive.visible = archiveVisible; archive.name = "archive";
    aEntries.forEach(([, e], i) => { m4.compose(new THREE.Vector3(e.rect.x + e.rect.w / 2, 0.1, e.rect.z + e.rect.d / 2), q, new THREE.Vector3(e.rect.w, 0.35, e.rect.d)); archive.setMatrixAt(i, m4); });
    districtGroup.add(archive);
    for (const [id, e] of districts) {
      if (e.depth > 1) continue;
      const hgt = Math.min(e.depth === 0 ? Math.max(5, span * 0.03) : Math.max(3, span * 0.02), Math.max(0, e.rect.w * (e.depth === 0 ? 0.11 : 0.09))); // big cities get bigger labels so they stay legible from the overview camera
      if (hgt < 1.1) continue;
      const col = new THREE.Color(colors.get(id.split("/")[0]) ?? "#94a3b8").lerp(new THREE.Color("#ffffff"), 0.4).getStyle();
      label(id.split("/").pop()!, e.rect.x + e.rect.w / 2, e.rect.z + e.rect.d / 2, hgt, col, maxH(id));
    }
    // landmarks: the few files worth finding at a glance (riskiest, most imported, first HTTP entry), each named above its roof
    if (!isServiceView) {
      const prod = graph.nodes.filter((n) => n.kind === "file" && !n.archive && n.role === "product" && layout.entries[n.id]?.kind === "building");
      const picks = new Set<string>();
      for (const n of [...prod].filter((x) => x.risk && x.risk.score >= 35).sort((a, b) => b.risk!.score - a.risk!.score).slice(0, 3)) picks.add(n.id);
      for (const n of [...prod].sort((a, b) => (b.metrics.fanIn ?? 0) - (a.metrics.fanIn ?? 0)).slice(0, 2)) if ((n.metrics.fanIn ?? 0) >= 5) picks.add(n.id);
      const entry = (graph.meta.api ?? []).find((a) => a.dir === "in" && a.kind === "http" && layout.entries[a.file]?.kind === "building"); if (entry) picks.add(entry.file);
      for (const id of picks) { const e = layout.entries[id]; label(id.split("/").pop()!, e.rect.x + e.rect.w / 2, e.rect.z + e.rect.d / 2, Math.max(1.6, span * 0.012), "#e2e8f0", heightOf(e) + 0.5); }
    }
  };
  rebuildDistricts();

  rebuildGates();

  // ---- roads, bridges, outer island (rebuilt when the world changes) -------------------------------------------
  const layerVis = { roads: true, tests: false, aux: false, bridges: true, std: false, island: true };
  let conn = buildConnections(graph, layout, uTime);
  const applyLayerVis = () => {
    conn.groups.roadsProduct.visible = layerVis.roads; conn.groups.roadsTests.visible = layerVis.tests; conn.groups.roadsAux.visible = layerVis.aux;
    conn.groups.bridgesPrimary.visible = layerVis.bridges; conn.groups.bridgesStdlib.visible = layerVis.std; conn.island.visible = layerVis.island;
  };
  let focusId: string | null = null;
  /** Roads and bridges of the selected building / district / package light up with count labels; the rest of the wiring stays faint. */
  const applyFocus = () => {
    if (!focusId) { conn.focus(null); return; }
    const ids = new Set<string>([focusId]);
    for (let n: GraphNode | undefined = nodeById.get(focusId); n; n = n.parent ? nodeById.get(n.parent) : undefined) { ids.add(n.id); if (n.service) ids.add(n.service); }
    conn.focus(ids);
  };
  const addConn = () => { scene.add(conn.island, ...Object.values(conn.groups)); applyLayerVis(); applyFocus(); };
  const rebuildConn = () => { scene.remove(conn.island, ...Object.values(conn.groups)); disposeGroup(conn.island); for (const g of Object.values(conn.groups)) disposeGroup(g); conn = buildConnections(graph, layout, uTime); addConn(); };
  addConn();

  // ---- post-processing ---------------------------------------------------------------------
  const { composer, bloom } = makeComposer(renderer, scene, camera);
  let bloomOn = true;

  const ccx = city.x + city.w / 2, ccz = city.z + city.d / 2;
  camera.position.set(ccx - span * 0.22, span * 0.50, ccz + span * 0.62);
  controls.target.set(ccx - span * 0.03, 0, ccz - span * 0.02); controls.update();
  /** jump the camera to a layout entry (used by screenshots) */
  const focus = (id: string, dist = 0) => {
    const e = layout.entries[id] ?? layout.world.external[id];
    if (!e) return false;
    const cx = e.rect.x + e.rect.w / 2, cz = e.rect.z + e.rect.d / 2, h = (e as any).h ?? 4, r = dist || Math.max(e.rect.w, e.rect.d) * 1.6 + 12;
    controls.target.set(cx, h * 0.45, cz); camera.position.set(cx - r * 0.45, h * 0.45 + r * 0.55, cz + r * 0.85); controls.update(); return true;
  };

  // ---- hover ---------------------------------------------------------------------------------
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(2, 2);
  const tip = $("tip");
  const slotAt = (inst: number) => slots[inst]?.id ?? null;
  canvas.addEventListener("pointermove", (ev) => {
    mouse.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
    ray.setFromCamera(mouse, camera);
    const hit = ray.intersectObject(buildings)[0], chip = conn.island.visible ? ray.intersectObject(conn.chips)[0] : undefined;
    const bid = hit && slotAt(hit.instanceId!);
    const pick = bid && (!chip || hit!.distance < chip.distance) ? "b" : chip ? "c" : "";
    if (!pick) { tip.style.display = "none"; return; }
    tip.style.display = "block"; tip.style.left = `${ev.clientX + 14}px`; tip.style.top = `${ev.clientY + 14}px`;
    tip.innerHTML = pick === "b" ? tipHtml(nodeById.get(bid!)!, issueScore) : chipHtml(graph, layout, conn.chipIds[chip!.instanceId!]);
  });

  // ---- preferences (persisted): color-blind-safe risk colors, reduced motion ---------------------------------
  const prefs: { cb: boolean; calm: boolean; hc: boolean; mood: string } = { cb: false, mood: "night", hc: matchMedia("(prefers-contrast: more)").matches, calm: matchMedia("(prefers-reduced-motion: reduce)").matches };
  try { Object.assign(prefs, JSON.parse(localStorage.getItem("cc:prefs") ?? "{}")); } catch { /* ignore corrupt prefs */ }
  const savePrefs = () => { try { localStorage.setItem("cc:prefs", JSON.stringify(prefs)); } catch { /* private mode */ } };

  // ---- camera animation, selection, UI --------------------------------------------------------
  let anim: { t0: number; dur: number; p0: THREE.Vector3; p1: THREE.Vector3; s0: THREE.Vector3; s1: THREE.Vector3 } | null = null;
  const flyTo = (target: THREE.Vector3, dist: number) => {
    const dir = new THREE.Vector3(-0.45, 0.55, 0.85).normalize();
    anim = { t0: performance.now(), dur: prefs.calm ? 1 : 950, p0: camera.position.clone(), p1: target.clone().add(dir.multiplyScalar(dist)), s0: controls.target.clone(), s1: target.clone() };
  };
  const resolve = (id: string) => {
    let n = nodeById.get(id);
    if (n?.kind === "function") n = nodeById.get(n.parent!);
    if (!n) return null;
    const ext = layout.world.external[n.id];
    if (ext) return { x: ext.rect.x + ext.rect.w / 2, z: ext.rect.z + ext.rect.d / 2, y: ext.h / 2, dist: 22, rect: ext.rect, h: ext.h };
    const e = layout.entries[n.id] ?? (n.service ? layout.entries[`service:${n.service}`] : undefined);
    if (!e) return null;
    const h = e.kind === "building" ? heightOf(e) : 0;
    return { x: e.rect.x + e.rect.w / 2, z: e.rect.z + e.rect.d / 2, y: h * 0.45, dist: e.kind === "building" ? Math.max(e.rect.w, e.rect.d) * 3.2 + h * 1.3 + 22 : Math.min(240, Math.max(e.rect.w, e.rect.d) * 1.5 + 22 + maxH(n.id) * 1.4), rect: e.rect, h };
  };
  const selLines = new THREE.LineSegments(new THREE.BufferGeometry(), new THREE.LineBasicMaterial({ color: new THREE.Color("#ffffff").multiplyScalar(2.2) })); selLines.visible = false; scene.add(selLines);
  let selected: string | null = null;
  let tourStop = false;
  let tracerSpot: Set<string> | null = null;
  const applySpot = () => { spotlight = tracerSpot; conn.groups.roadsProduct.visible = !spotlight && layerVis.roads; conn.groups.bridgesPrimary.visible = !spotlight && layerVis.bridges; placeBuildings(); };
  // ---- request trace: spotlight dims everything but the traced files; the tracer draws the pulse and arcs ----------
  const tracer = createTracer({
    scene, span, calm: () => prefs.calm,
    pointOf: (id) => {
      const sl = slotById.get(id);
      if (sl && sl.id) { const { x, z, w, d } = sl.e.rect; return new THREE.Vector3(x + w / 2, 0.1 + sl.curH + 0.25, z + d / 2); }
      const e = layout.world.external[id];
      return e ? new THREE.Vector3(e.rect.x + e.rect.w / 2, e.h + 0.9, e.rect.z + e.rect.d / 2) : null;
    },
    setSpotlight: (ids) => { tracerSpot = ids; applySpot(); },
    follow: (p) => { const d = p.clone().sub(controls.target).multiplyScalar(0.05); controls.target.add(d); camera.position.add(d); },
  });
  let blastFor: string | null = null;
  const setBlast = (id: string | null) => {
    blastFor = id;
    if (!id) { if (!tracer.state.total) tracerSpot = null; applySpot(); return; }
    const b = blastRadius(graph, id);
    tracerSpot = new Set([id, ...b.direct, ...b.transitive]);
    applySpot(); toast(`blast radius: <b>${b.direct.length + b.transitive.length}</b> files depend on this one`);
  };
  const ctx: UiCtx = {
    graph, layout, nodeById, tracer, blast: setBlast, blastOn: () => blastFor,
    go: (id) => { const r = resolve(id); if (r) flyTo(new THREE.Vector3(r.x, r.y, r.z), r.dist); ctx.select(id); },
    select: (id) => {
      if (blastFor && id !== blastFor) setBlast(null);
      selected = id; focusId = id; applyFocus(); renderDetail(ctx, id);
      $("sr").textContent = id ? $("detail").innerText.replace(/\s+/g, " ").slice(0, 420) : "selection cleared";
      const r = id ? resolve(id) : null;
      if (!r) { selLines.visible = false; return; }
      const { x, z, w, d } = r.rect, h = r.h || 0.4, y0 = 0.1, pts: number[] = [];
      const X = [x, x + w], Z = [z, z + d], Y = [y0, y0 + h + 0.3];
      for (const yy of Y) for (const [a, b] of [[[X[0], Z[0]], [X[1], Z[0]]], [[X[1], Z[0]], [X[1], Z[1]]], [[X[1], Z[1]], [X[0], Z[1]]], [[X[0], Z[1]], [X[0], Z[0]]]]) pts.push(a[0], yy, a[1], b[0], yy, b[1]);
      if (r.h) for (const xx of X) for (const zz of Z) pts.push(xx, Y[0], zz, xx, Y[1], zz);
      selLines.geometry.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3)); selLines.visible = true;
    },
    setFilter: (f) => { filter = f; placeBuildings(); rebuildFx(); },
    setColorMode: (m) => { colorMode = m; placeBuildings(); rebuildFx(); drawMapState = initMinimap(ctx, (n) => colorOf(n), (x, z) => flyTo(new THREE.Vector3(x, 0, z), span * 0.45)); drawMap(); }, // the minimap re-bakes so it always matches the city colours
    guide: () => {
      const stops = buildTour(graph); const cap = $("tourcap");
      if (!stops.length) { cap.style.display = "none"; return; }
      let i = 0;
      const show = () => { const st = stops[i]; cap.style.display = "block"; cap.innerHTML = `<div class="k">stop ${i + 1} of ${stops.length}</div><b>${st.title}</b><div style="margin:4px 0 8px">${st.text.replace(/[<&]/g, (c) => (c === "<" ? "&lt;" : "&amp;"))}</div><button id="tprev" ${i ? "" : "disabled"}>◀ back</button> <button id="tnext">${i === stops.length - 1 ? "finish" : "next ▶"}</button> <button id="tstop">✕</button>`; ctx.go(st.id);
        $("tprev").onclick = () => { i--; show(); }; $("tnext").onclick = () => { if (i >= stops.length - 1) cap.style.display = "none"; else { i++; show(); } }; $("tstop").onclick = () => { cap.style.display = "none"; }; };
      show();
    },
    tour: () => {
      const ids = graph.nodes.filter((n) => n.kind === "file" && n.role === "product" && n.risk).sort((a, b) => b.risk!.score - a.risk!.score).slice(0, 10).map((n) => n.id);
      let i = 0; const step = () => { if (i >= ids.length || tourStop) return; ctx.go(ids[i++]); setTimeout(step, 4200); };
      tourStop = false; step();
    },
  };

  // click selects; double-click flies; click on empty ground selects the district under the cursor
  let down = { x: 0, y: 0 };
  canvas.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; tourStop = true; anim = null; });
  const pickAt = (ev: MouseEvent): string | null => {
    mouse.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1); ray.setFromCamera(mouse, camera);
    const hit = ray.intersectObject(buildings)[0], chip = conn.island.visible ? ray.intersectObject(conn.chips)[0] : undefined;
    const bid = hit && slotAt(hit.instanceId!);
    if (bid && (!chip || hit!.distance < chip.distance)) return bid;
    if (chip) return conn.chipIds[chip.instanceId!];
    const p = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), new THREE.Vector3());
    if (!p) return null;
    let best: string | null = null, area = Infinity;
    for (const [id, e] of districts) if (p.x >= e.rect.x && p.x <= e.rect.x + e.rect.w && p.z >= e.rect.z && p.z <= e.rect.z + e.rect.d && e.rect.w * e.rect.d < area) { best = id; area = e.rect.w * e.rect.d; }
    return best;
  };
  canvas.addEventListener("pointerup", (e) => { if (Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) ctx.select(pickAt(e)); });
  canvas.addEventListener("dblclick", (e) => { const id = pickAt(e); if (id) ctx.go(id); });
  addEventListener("keydown", (e) => { if (e.key === "Escape") ctx.select(null); });
  addEventListener("keydown", (e) => { if (e.key === " " && tracer.state.total && !/input|select|textarea|button/i.test((e.target as HTMLElement).tagName)) { e.preventDefault(); tracer.toggle(); } });

  // ---- HUD, layers, legend ---------------------------------------------------------------------
  const m = graph.meta;
  $("hud").innerHTML = `<h1>${escH(m.repo.toUpperCase())} <span id="live" title="live update stream"></span></h1><a id="homelink" href="#" style="display:none;font-size:11.5px;color:#8fd0ff">⌂ Home</a><div id="hudstats"></div>
    <div class="tb">
      <button id="viewtoggle" class="wide"></button>
      <button id="ttbtn" title="scrub through the repo's git history">⏱ Time travel</button>
      <button id="guide" title="step through the notable findings of this repo">🧭 Guided tour</button>
      <button id="heatbtn" title="colour buildings by risk: a heat-map of where the trouble is (H)">🌡 Risk heat</button>
      <button id="shot" title="save the current view as a PNG">📷 Save PNG</button>
    </div>
    <details><summary>Layers</summary>
    ${[["l-roads", "roads (product import coupling)", true], ["l-tests", "roads from tests", false], ["l-aux", "roads from scripts / audit", false], ["l-bridges", "bridges: third-party + runtime systems", true], ["l-std", "bridges: standard library", false],
      ["l-island", "outer island", true], ["l-gates", "gates (exposed HTTP routes)", true], ["l-damage", "damage (smoke, sparks) + beacons", true], ["l-heat", "risk heat-map", false], ["l-arch", "non-code (archive) lots", false], ["l-ghost", "ghost unreferenced files (no importer, or holds never-called names)", false], ["l-cx", "height = complexity (default: size)", false], ["l-low", "low-quality mode", false], ["l-cb", "color-blind-safe risk colors", false], ["l-hc", "high-contrast interface (K)", false], ["l-calm", "reduced motion", false]]
      .map(([id, t, on]) => `<label><input type="checkbox" id="${id}" ${on ? "checked" : ""}> ${t}</label>`).join("")}</details>`;
  fetch("/api/info").then((r) => r.json()).then((i: { home: string | null }) => { const a = document.getElementById("homelink") as HTMLAnchorElement | null; if (a && i.home) { a.href = i.home; a.style.display = "inline-block"; } }).catch(() => {});
  const renderStats = () => {
    const nHigh = graph.nodes.filter((n) => n.kind === "file" && n.role === "product" && n.risk && n.risk.level !== "healthy" && n.risk.level !== "watch").length;
    const cell = (n: number | string, l: string, cls = "") => `<div class="${cls}"><b>${n}</b><span>${l}</span></div>`;
    $("hudstats").innerHTML = `<div class="stats">${cell(layout.stats.buildings, "buildings")}${cell(layout.stats.districts, "districts")}${cell(nHigh, "high-risk", nHigh ? "risk" : "")}${cell(layout.world.roads.filter((r) => r.cls === "product").length, "district roads")}${cell(graph.edges.filter((e) => e.kind === "import").length, "file imports")}${cell(layout.world.bridges.length, "bridges")}</div><div class="meta">commit ${graph.meta.commit?.slice(0, 8) ?? "n/a"} · ${isServiceView ? "service" : "file"}-level view</div>`;
  };
  renderStats();
  // screenshot: render, then read the canvas in the same task (the drawing buffer is cleared after compositing)
  $("guide").onclick = () => ctx.guide();
  $("heatbtn").onclick = () => { const c = $<HTMLInputElement>("l-heat"); c.checked = !c.checked; c.dispatchEvent(new Event("change")); $("heatbtn").style.background = c.checked ? "#3a1f1f" : "#12203f"; };
  $("shot").onclick = () => {
    if (bloomOn) composer.render(); else renderer.render(scene, camera);
    canvas.toBlob((b) => { if (!b) return; const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = `${graph.meta.repo}-city.png`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }, "image/png");
  };
  const vt = $("viewtoggle"); vt.textContent = isServiceView ? "service view  ⇄  file view" : "file view  ⇄  service view";
  vt.onclick = () => { const u = new URL(location.href); u.searchParams.set("view", isServiceView ? "file" : "service"); location.href = u.toString(); };
  const on = (id: string, fn: (v: boolean) => void) => { $<HTMLInputElement>(id).onchange = (e) => fn((e.target as HTMLInputElement).checked); };
  const resize = () => { renderer.setSize(innerWidth, innerHeight, false); composer.setSize(innerWidth, innerHeight); bloom.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  const setLayer = (k: keyof typeof layerVis, v: boolean) => { layerVis[k] = v; applyLayerVis(); };
  const api = {
    roads: (v: boolean) => setLayer("roads", v), tests: (v: boolean) => setLayer("tests", v), aux: (v: boolean) => setLayer("aux", v),
    bridges: (v: boolean) => setLayer("bridges", v), std: (v: boolean) => setLayer("std", v), island: (v: boolean) => setLayer("island", v),
    damage: (v: boolean) => (fx.visible = v), gates: (v: boolean) => (gateGroup.visible = v), heat: (v: boolean) => (bU.uHeat.value = v ? 1 : 0),
    ghost: (v: boolean) => { ghostOn = v; placeBuildings(); },
    arch: (v: boolean) => { archiveVisible = v; const a = districtGroup.getObjectByName("archive"); if (a) a.visible = v; },
    cx: (v: boolean) => { heightMode = v ? "complexity" : "sloc"; for (const s of slots) if (s.id !== null) s.curH = heightOf(s.e); placeBuildings(); rebuildFx(); rebuildGates(); },
    cb: (v: boolean) => { prefs.cb = v; savePrefs(); setColorBlindSafe(v); placeBuildings(); rebuildFx(); },
    hc: (v: boolean) => { prefs.hc = v; savePrefs(); document.body.classList.toggle("hc", v); },
    calm: (v: boolean) => { prefs.calm = v; savePrefs(); bU.uSway.value = v ? 0 : 1; motes.visible = !v; },
    low: (v: boolean) => { bloomOn = !v; bU.uSway.value = v ? 0 : 1; motes.visible = !v; renderer.setPixelRatio(v ? 1 : Math.min(devicePixelRatio, 2)); resize(); },
  };
  on("l-roads", api.roads); on("l-tests", api.tests); on("l-aux", api.aux); on("l-bridges", api.bridges); on("l-std", api.std); on("l-island", api.island);
  on("l-cb", api.cb); on("l-hc", api.hc); on("l-calm", api.calm); on("l-damage", api.damage); on("l-gates", api.gates); on("l-heat", api.heat); on("l-arch", api.arch); on("l-ghost", api.ghost); on("l-cx", api.cx); on("l-low", api.low);

  const svc = m.services.map((s, i) => `<div><i style="background:${SERVICE_HUES[i % SERVICE_HUES.length]}"></i>${s}</div>`).join("");
  $("legend").innerHTML = `<details open><summary>Legend</summary><b>Product subsystems</b>${svc}<b style="display:block;margin-top:6px">Other zones</b>`
    + m.zones.filter((z) => z.files > 0 && z.role !== "product").map((z) => `<div><i style="background:${colors.get(z.id)}"></i>${z.id} <span style="opacity:.5">${z.role}</span></div>`).join("")
    + `<b style="display:block;margin-top:6px">Outer island</b><div><i style="background:${EXT_COLORS.system}"></i>runtime systems (inferred)</div><div><i style="background:${EXT_COLORS.thirdparty}"></i>third-party packages</div>`
    + `<b style="display:block;margin-top:6px">Risk &amp; damage</b><div><i style="background:var(--watch,#ffa01f)"></i>amber windows = watch</div><div><i style="background:var(--high,#ff2a1a)"></i>red windows, lean, beacon = high</div><div><i style="background:#555c70"></i>dark/flickering windows, smoke, sparks = issues</div>`
    + `<b style="display:block;margin-top:6px">API surface</b><div><i style="background:#3dffb0"></i>green halo over the roof = exposes HTTP/WS routes</div><b style="display:block;margin-top:6px">Infrastructure and data</b><div><i style="background:#2dd4bf"></i>teal flat lot = infra / schema files (compose, CI, proto)</div><b style="display:block;margin-top:6px">Roads and bridges</b><div><i style="background:#ff4fd8"></i>magenta road = files on it import each other in a cycle</div><div><i style="background:#f5f3ff"></i>white package chip = imported but not declared in any manifest</div><b style="display:block;margin-top:6px">Structure color mode</b><div><i style="background:#ff4fd8"></i>import cycle</div><div><i style="background:#9b6bff"></i>duplicated block</div><div><i style="background:#c8d0e0"></i>no static importer</div><div><i style="background:#2ee6d6"></i>hub (fan-in+out ≥ 12)</div><b style="display:block;margin-top:6px">Uncommitted changes color mode</b><div><i style="background:#22d3ee"></i>modified vs HEAD</div><div><i style="background:#7dff6b"></i>new / untracked</div><b style="display:block;margin-top:6px">Hotspot color mode</b><div><i style="background:#ff4fd8"></i>frequently changed AND complex</div><b style="display:block;margin-top:6px">Live changes</b><div><i style="background:#5fd4ff"></i>cyan pulse = new / edited file</div><div><i style="background:#ff4030"></i>red pulse + crumble = deleted file</div>`
    + `<div style="opacity:.55;margin-top:4px">${isServiceView ? "building = service (own files)" : "building = file"} · height ∝ √SLOC · lit windows ≈ functions<br>roads = import coupling (exact); faint bridges = inferred<br>tests/aux drawn at reduced scale</div></details>`;

  $("hud").appendChild($("filters"));
  const tabs = document.createElement("div"); tabs.id = "tabs"; $("hud").insertBefore(tabs, $("hud").querySelector("details"));
  const panes = document.createElement("div"); panes.id = "panes"; tabs.after(panes);
  // the HUD never runs under the bottom-left stack (top-10 + minimap): its height follows the space above that stack
  const fitHud = () => { const top = $("top10").getBoundingClientRect().top; $("hud").style.maxHeight = `${Math.max(180, top - 14 - 10)}px`; };
  new ResizeObserver(fitHud).observe($("top10")); addEventListener("resize", fitHud); fitHud();
  for (const id of ["trace", "people", "quality", "api", "deps", "infra", "env", "data", "docs", "secrets"]) { const dp = document.createElement("div"); dp.id = id; dp.className = "pane"; panes.appendChild(dp); }
  initSearch(ctx); initTop10(ctx); initFilters(ctx); initDeps(ctx); initApi(ctx); initSecrets(ctx); initInfra(ctx); initEnv(ctx); initData(ctx); initDocs(ctx); initQuality(ctx); initPeople(ctx); initTrace(ctx);
  let drawMapState = initMinimap(ctx, (n) => colorOf(n), (x, z) => flyTo(new THREE.Vector3(x, 0, z), span * 0.45));
  const groundPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), rc = new THREE.Raycaster();
  /** Ground footprint of the camera view (four screen corners cast onto y = 0; rays above the horizon are cut off at 2 spans). */
  const viewFootprint = () => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([sx, sy]) => {
    rc.setFromCamera(new THREE.Vector2(sx, sy), camera);
    const hit = rc.ray.intersectPlane(groundPlane, new THREE.Vector3());
    const far = hit && hit.distanceTo(camera.position) < span * 4 ? hit : camera.position.clone().add(new THREE.Vector3(rc.ray.direction.x, 0, rc.ray.direction.z).normalize().multiplyScalar(span * 2));
    return { x: far.x, z: far.z };
  });
  const drawMap = () => drawMapState(camera.position, controls.target, viewFootprint());

  setMood(prefs.mood);
  $<HTMLInputElement>("l-hc").checked = prefs.hc; document.body.classList.toggle("hc", prefs.hc);
  $<HTMLInputElement>("l-cb").checked = prefs.cb; $<HTMLInputElement>("l-calm").checked = prefs.calm;
  setColorBlindSafe(prefs.cb); if (prefs.cb) { placeBuildings(); rebuildFx(); }
  if (prefs.calm) { bU.uSway.value = 0; motes.visible = false; }

  // ---- camera bookmarks (saved per repo in localStorage) -----------------------------------------------------
  type BM = { name: string; p: number[]; t: number[] };
  const bmKey = `cc:bm:${graph.meta.repo}`;
  let bms: BM[] = []; try { bms = JSON.parse(localStorage.getItem(bmKey) ?? "[]"); } catch { bms = []; }
  const bmHost = document.createElement("div"); bmHost.id = "bms"; $("hud").insertBefore(bmHost, $("tabs"));
  const flyToView = (b: BM) => { anim = { t0: performance.now(), dur: prefs.calm ? 1 : 900, p0: camera.position.clone(), p1: new THREE.Vector3(...b.p), s0: controls.target.clone(), s1: new THREE.Vector3(...b.t) }; };
  const renderBms = () => {
    bmHost.innerHTML = `<button id="bm-add" title="save the current camera view (B)">★ save view</button>` + bms.map((b, i) => `<span class="bm"><a href="#" data-bm="${i}" title="go to view ${i + 1}">${i + 1}. ${escH(b.name)}</a><u data-del="${i}" title="delete">×</u></span>`).join("");
    $("bm-add").onclick = addBm;
    bmHost.querySelectorAll<HTMLElement>("[data-bm]").forEach((a) => (a.onclick = (e) => { e.preventDefault(); flyToView(bms[+a.dataset.bm!]); }));
    bmHost.querySelectorAll<HTMLElement>("[data-del]").forEach((u) => (u.onclick = () => { bms.splice(+u.dataset.del!, 1); saveBms(); renderBms(); }));
  };
  const saveBms = () => { try { localStorage.setItem(bmKey, JSON.stringify(bms)); } catch { /* private mode */ } };
  const addBm = () => { bms.push({ name: selected ? selected.split("/").pop()! : `view ${bms.length + 1}`, p: camera.position.toArray(), t: controls.target.toArray() }); bms = bms.slice(-9); saveBms(); renderBms(); toast(`★ view saved (${bms.length})`); };
  renderBms();

  // ---- keyboard shortcuts + help ----------------------------------------------------------------------------
  const help = document.createElement("div"); help.id = "help"; help.className = "panel"; help.style.display = "none";
  help.innerHTML = `<h2>Keyboard</h2><div class="kb"><b>/</b> search · <b>Esc</b> close / deselect · <b>?</b> this help<br><b>R</b> reset view · <b>B</b> save view · <b>1-9</b> go to saved view<br><b>H</b> risk heat-map · <b>D</b> damage effects · <b>G</b> gates · <b>]</b> / <b>[</b> next / previous risky file · <b>N</b> lighting (night / dusk / dawn) · <b>K</b> high contrast · <b>U</b> guided tour · <b>C</b> cycle color mode · <b>T</b> time travel · <b>M</b> reduced motion<br>Mouse: drag = orbit · right-drag = pan · wheel = zoom · click = select · double-click = fly to</div><div class="k">click anywhere to close</div>`;
  document.body.appendChild(help); help.onclick = () => (help.style.display = "none");
  const home = { p: camera.position.clone(), t: controls.target.clone() };
  const modes: ColorMode[] = ["zone", "owner", "churn", "language", "structure", "hotspot", "changed"];
  let modeIdx = 0;
  const toggleBox = (id: string) => { const el = $<HTMLInputElement>(id); el.checked = !el.checked; el.dispatchEvent(new Event("change")); };
  addEventListener("keydown", (e) => {
    const tag = (document.activeElement?.tagName ?? "").toLowerCase();
    if (tag === "input" || tag === "select" || tag === "textarea" || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = e.key.toLowerCase();
    if (k === "?") help.style.display = help.style.display === "none" ? "block" : "none";
    else if (k === "escape") help.style.display = "none";
    else if (k === "r") flyToView({ name: "", p: home.p.toArray(), t: home.t.toArray() });
    else if (k === "b") addBm();
    else if (k >= "1" && k <= "9" && bms[+k - 1]) flyToView(bms[+k - 1]);
    else if (k === "h") toggleBox("l-heat");
    else if (k === "d") toggleBox("l-damage");
    else if (k === "g") toggleBox("l-gates");
    else if (k === "m") toggleBox("l-calm");
    else if (k === "t") document.getElementById("ttbtn")?.click();
    else if (k === "]" || k === "[") {
      // keyboard walk through the riskiest product files (a text path to every important building)
      const order = graph.nodes.filter((n) => n.kind === "file" && !n.archive && n.role === "product" && n.risk).sort((a, b) => b.risk!.score - a.risk!.score).slice(0, 50).map((n) => n.id);
      if (order.length) { const at = selected ? order.indexOf(selected) : -1; ctx.go(order[(at + (k === "]" ? 1 : -1) + order.length) % order.length]); }
    }
    else if (k === "n") { const order = ["night", "dusk", "dawn"]; prefs.mood = order[(order.indexOf(prefs.mood) + 1) % order.length]; savePrefs(); setMood(prefs.mood); toast(`lighting: ${prefs.mood} (colors and risk unchanged)`); }
    else if (k === "u") ctx.guide();
    else if (k === "k") { const c = $<HTMLInputElement>("l-hc"); c.checked = !c.checked; c.dispatchEvent(new Event("change")); }
    else if (k === "c") { modeIdx = (modeIdx + 1) % modes.length; ctx.setColorMode(modes[modeIdx]); const sel = document.getElementById("f-color") as HTMLSelectElement | null; if (sel) sel.value = modes[modeIdx]; toast(`color: ${modes[modeIdx]}`); }
  });
  // first-visit welcome card (skipped for automated browsers so tests and screenshots stay clean)
  try {
    if (!navigator.webdriver && !localStorage.getItem("cc:welcomed")) {
      const w = document.createElement("div"); w.className = "panel"; w.id = "welcome";
      w.style.cssText = "left:50%;bottom:120px;transform:translateX(-50%);width:min(520px,92vw);z-index:8;font-size:12.5px";
      w.innerHTML = `<b>How to read this city</b><div style="margin:6px 0 8px;line-height:1.5">A <b>building</b> is a file (taller = more code), a <b>district</b> is a directory, lit <b>windows</b> are functions, <b>roads</b> are imports, <b>bridges</b> lead to outside packages and systems. <span style="color:var(--high,#ff5a4d)">Amber and red mean risk, nothing else.</span> Click a building for details, press <b>/</b> to search, <b>U</b> for a guided tour, <b>?</b> for all shortcuts.</div><button id="welcome-ok" style="background:#12203f;color:#cfe;border:1px solid #2a4a8a;border-radius:5px;padding:3px 12px;cursor:pointer">got it</button>`;
      document.body.appendChild(w);
      $("welcome-ok").onclick = () => { w.remove(); try { localStorage.setItem("cc:welcomed", "1"); } catch { /* private mode */ } };
    }
  } catch { /* storage unavailable */ }
  setTimeout(() => { if (!localStorage.getItem("cc:hint")) { toast("press <b>?</b> for keyboard shortcuts"); try { localStorage.setItem("cc:hint", "1"); } catch { /* ignore */ } } }, 2500);

  // ---- insight tabs: one tab per analysis panel, with a count badge; empty panels are hidden -----------------
  let activeTab = "";
  const renderTabs = () => {
    const mt = graph.meta;
    const defs: [string, string, number, boolean][] = [
      ["trace", "Trace", mt.trace?.entries.length ?? 0, false], ["people", "People", mt.people?.keyPerson.length ?? 0, false], ["quality", "Structure", (mt.quality?.cycles.length ?? 0) + (mt.quality?.dups.length ?? 0), false],
      ["api", "API", (mt.api ?? []).filter((e) => e.dir === "in" && (e.kind === "http" || e.kind === "ws")).length, false],
      ["deps", "Deps", (mt.deps?.undeclared.length ?? 0) + (mt.deps?.declared.filter((d) => d.direct && d.usage === "not-seen" && d.scope !== "dev").length ?? 0), false],
      ["infra", "Infra", mt.infra?.length ?? 0, false], ["env", "Env", mt.env?.length ?? 0, false], ["data", "Data", mt.data?.tables.length ?? 0, false], ["docs", "Docs", mt.docs?.broken.length ?? 0, false], ["secrets", "Secrets", graph.issues.filter((i) => i.source === "secret").length, true],
    ];
    const present = defs.filter(([id]) => $(id).innerHTML.trim() !== "");
    if (!present.some(([id]) => id === activeTab)) activeTab = "";
    $("tabs").setAttribute("role", "tablist"); $("tabs").innerHTML = present.map(([id, label, n, danger]) => `<button role="tab" aria-selected="${id === activeTab}" data-tab="${id}" class="${id === activeTab ? "on" : ""}${danger && n ? " danger" : ""}">${label}${n ? ` <b>${n}</b>` : ""}</button>`).join("");
    $("tabs").querySelectorAll<HTMLElement>("button").forEach((b) => (b.onclick = () => { activeTab = activeTab === b.dataset.tab ? "" : b.dataset.tab!; renderTabs(); }));
    for (const [id] of defs) { const pane = $(id); pane.style.display = id === activeTab ? "block" : "none"; const d = pane.querySelector("details"); if (d) d.open = true; }
  };
  renderTabs();

  // ---- live updates over WebSocket (file-level view) ---------------------------------------------------------
  const toast = (html: string, cls = "") => {
    const el = document.createElement("div"); el.className = "toast " + cls; el.innerHTML = html; $("toasts").appendChild(el);
    while ($("toasts").children.length > 5) $("toasts").firstChild!.remove();
    setTimeout(() => { el.style.opacity = "0"; setTimeout(() => el.remove(), 600); }, 7000);
  };
  let seq = graph.meta.seq ?? 0;
  const applyUpdate = (u: LiveUpdate, quiet = false) => {
    graph = applyGraphDiff(graph, u.graph);
    nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
    ctx.graph = graph; ctx.nodeById = nodeById;
    computeIssueScore(); churnMax = maxChurn();
    let districtsDirty = false;
    for (const id of u.layout.entriesRemove) {
      const e = layout.entries[id]; delete layout.entries[id];
      if (e?.kind === "building") { const s = slotById.get(id); if (s) { s.dying = true; s.flash = -1; } } else districtsDirty = true;
    }
    for (const [id, e] of Object.entries(u.layout.entriesUpsert)) {
      layout.entries[id] = e;
      if (e.kind !== "building") { districtsDirty = true; continue; }
      const s = slotById.get(id);
      if (s) { s.e = e; s.dying = false; } else addSlot(id, e, true);
    }
    layout.world = u.layout.world; layout.stats = u.layout.stats; layout.bounds = u.layout.bounds;
    for (const s of slots) if (s.id !== null && !s.dying) { const n = nodeById.get(s.id); if (n) { s.node = n; s.tgtRisk = (n.risk?.score ?? 0) / 100; } }
    for (const f of u.files.changed) { const s = slotById.get(f); if (s) s.flash = 0.8; }
    for (const f of u.files.added) { const s = slotById.get(f); if (s) s.flash = 1; }
    if (districtsDirty) rebuildDistricts();
    rebuildConn(); placeBuildings(); rebuildFx();
    // keep the panels consistent with the new data
    renderStats(); initTop10(ctx); initSearch(ctx); initDeps(ctx); initApi(ctx); initSecrets(ctx); initInfra(ctx); initEnv(ctx); initData(ctx); initDocs(ctx); initQuality(ctx); initPeople(ctx); initTrace(ctx); renderTabs(); rebuildGates();
    drawMapState = initMinimap(ctx, (n) => colorOf(n), (x, z) => flyTo(new THREE.Vector3(x, 0, z), span * 0.45));
    if (selected && !nodeById.has(selected)) ctx.select(null); else if (selected) renderDetail(ctx, selected);
    for (const n of quiet ? [] : u.notes.slice(0, 4)) {
      const name = escH(n.id.split("/").slice(-2).join("/"));
      if (n.what === "added") toast(`＋ <b>${name}</b> added`, "add");
      else if (n.what === "removed") toast(`✖ <b>${name}</b> deleted`, "del");
      else if (n.what === "risk") toast(`${(n.delta ?? 0) >= 0 ? "▲" : "▼"} <b>${name}</b> risk ${n.from?.toFixed(1)} → ${n.to?.toFixed(1)} (${n.level})`, (n.delta ?? 0) >= 0 ? "up" : "down");
      else if (n.what === "issues") toast(`⚠ <b>${name}</b> damage ${n.from} → ${n.to}`, (n.to ?? 0) > (n.from ?? 0) ? "up" : "down");
    }
    if (!quiet && u.notes.length > 4) toast(`… and ${u.notes.length - 4} more changes`);
    (window as any).__city.stats = layout.stats;
  };
  let traveling = false, missedLive = false; // while the city shows a past commit, live diffs are held back
  const applyLive = (u: LiveUpdate) => {
    if (traveling) { missedLive = true; return; }
    if (u.seq !== seq + 1) { location.reload(); return; } // missed a message: resync from scratch
    seq = u.seq;
    applyUpdate(u);
    (window as any).__city.seq = seq;
  };

  // ---- time travel: scrub through sampled commits; the server computes forward/backward diffs in a throwaway clone ------------
  if (!(window as any).__STATIC && !isServiceView) {
    type Step = { fwd: LiveUpdate; back: LiveUpdate };
    let tl: { frames: { sha: string; at: number; author: string; subject: string; files: number }[]; steps: Step[] } | null = null;
    let idx = 0, run = 0, playTimer: ReturnType<typeof setInterval> | null = null;
    const bar = $("tt"), label = $("ttlabel"), slider = $<HTMLInputElement>("ttslider"), playBtn = $("ttplay");
    // net file changes between this sample and the present: replay the forward diffs (a file added then removed cancels out)
    const netDiff = (i: number, j: number) => {
      const added = new Set<string>(), removed = new Set<string>(), changed = new Set<string>();
      for (let k = i; k < Math.min(j, tl!.steps.length); k++) {
        const f = tl!.steps[k].fwd.files;
        for (const x of f.added) { if (removed.has(x)) { removed.delete(x); changed.add(x); } else added.add(x); }
        for (const x of f.removed) { if (added.has(x)) added.delete(x); else { removed.add(x); changed.delete(x); } }
        for (const x of f.changed) if (!added.has(x)) changed.add(x);
      }
      return { added, removed, changed };
    };
    const sinceNow = (i: number) => { const d = netDiff(i, tl!.steps.length); return { added: d.added.size, removed: d.removed.size, changed: d.changed.size }; };
    const show = (i: number) => {
      const f = tl!.frames[i], d = i < tl!.frames.length - 1 ? sinceNow(i) : null;
      label.innerHTML = f.sha === "" ? `<b>${new Date(f.at * 1000).toISOString().slice(0, 10)}</b> · before the first commit · 0 files<br><span class="k">an empty city: step forward to watch the first commit rise${d ? ` (vs now: ${d.added} files added since)` : ""}</span>` : `<b>${new Date(f.at * 1000).toISOString().slice(0, 10)}</b> · ${escH(f.author)} · ${f.files} files<br><span class="k">${f.subject.replace(/[<>&]/g, "").slice(0, 90)}</span>${d ? `<br><span class="k">vs now: ${d.added} files added since, ${d.changed} changed, ${d.removed} removed</span>` : ""}`;
      slider.value = String(i); if (cmp.value !== "") showCmp();
      ticks.querySelectorAll<HTMLElement>("i").forEach((t, k) => { t.classList.toggle("on", k === i); t.classList.toggle("past", k < i); });
    };
    // compare two points in history: net file changes between the chosen sample and the one on screen (composed from the recorded diffs)
    const cmp = $<HTMLSelectElement>("ttcmp"), diffEl = $("ttdiff");
    let cmpSet: Set<string> | null = null;
    const showCmp = () => {
      const k = cmp.value === "" ? -1 : +cmp.value; cmpSet = null;
      if (k < 0 || k === idx) { diffEl.textContent = ""; if (!tracer.state.total && blastFor === null) { tracerSpot = null; applySpot(); } return; }
      const a = Math.min(k, idx), b = Math.max(k, idx), d = netDiff(a, b), fr = tl!.frames;
      cmpSet = new Set([...d.added, ...d.changed]);
      diffEl.innerHTML = `${new Date(fr[a].at * 1000).toISOString().slice(0, 10)} → ${new Date(fr[b].at * 1000).toISOString().slice(0, 10)}: <b>${d.added.size}</b> files added, <b>${d.changed.size}</b> changed, <b>${d.removed.size}</b> removed (file level; from the sampled commits' diffs)`;
    };
    cmp.onchange = showCmp;
    $("ttcmpbtn").onclick = () => { if (!cmpSet || !cmpSet.size) return; tracerSpot = cmpSet; applySpot(); toast(`${cmpSet.size} files added or changed in that range are lit; the rest is dimmed`); };
    // commit markers: one tick per sampled commit, as tall as the number of files that commit changed (from the real diffs)
    const ticks = $("ttticks");
    const drawTicks = () => {
      const n = tl!.frames.length, size = (k: number) => { if (k === 0) return 1; const f = tl!.steps[k - 1].fwd.files; return f.added.length + f.removed.length + f.changed.length; };
      const sizes = tl!.frames.map((_, k) => size(k)), mx = Math.max(1, ...sizes);
      ticks.innerHTML = tl!.frames.map((f, k) => `<i data-k="${k}" style="height:${Math.max(12, Math.round(100 * Math.sqrt(sizes[k] / mx)))}%" title="${escH(new Date(f.at * 1000).toISOString().slice(0, 10))} · ${sizes[k]} file(s) changed · ${escH(f.subject.slice(0, 60))}"></i>`).join("");
      ticks.querySelectorAll<HTMLElement>("i").forEach((t) => (t.onclick = () => { stopPlay(); void goto(+t.dataset.k!); }));
      void n;
    };
    const goto = async (target: number) => {
      const my = ++run; traveling = true;
      while (idx !== target && my === run) {
        const dir = target > idx ? 1 : -1, step = dir > 0 ? tl!.steps[idx].fwd : tl!.steps[idx - 1].back;
        applyUpdate(step, true); idx += dir; show(idx);
        await new Promise((r) => setTimeout(r, 160));
      }
      if (my === run && idx === tl!.frames.length - 1) { traveling = false; if (missedLive) location.reload(); }
    };
    const stopPlay = () => { if (playTimer) clearInterval(playTimer); playTimer = null; playBtn.textContent = "▶"; };
    const open = async () => {
      bar.style.display = "block"; label.textContent = "preparing history…";
      if (!tl) {
        await fetch("/api/timeline/start", { method: "POST" });
        for (;;) {
          const st = await fetch("/api/timeline/status").then((r) => r.json());
          if (st.state === "error") { label.textContent = `time travel unavailable: ${st.msg}`; return; }
          if (st.state === "done") break;
          label.textContent = `${st.msg} (${st.done}/${st.total})`;
          await new Promise((r) => setTimeout(r, 700));
        }
        tl = await fetch("/api/timeline").then((r) => r.json());
        slider.max = String(tl!.frames.length - 1); drawTicks();
        cmp.innerHTML = `<option value="">choose a commit…</option>` + tl!.frames.map((f, k) => `<option value="${k}">${new Date(f.at * 1000).toISOString().slice(0, 10)} · ${escH(f.subject.slice(0, 34))}</option>`).join("");
        $("ttcmprow").style.display = "block";
      }
      idx = tl!.frames.length - 1; show(idx); slider.disabled = false;
    };
    $("ttbtn").onclick = () => { if (bar.style.display === "block") { stopPlay(); if (tl) void goto(tl.frames.length - 1); bar.style.display = "none"; } else void open(); };
    slider.oninput = () => { stopPlay(); void goto(+slider.value); };
    $("ttnow").onclick = () => { stopPlay(); if (tl) void goto(tl.frames.length - 1); };
    playBtn.onclick = () => {
      if (!tl) return;
      if (playTimer) { stopPlay(); return; }
      playBtn.textContent = "❚❚";
      if (idx >= tl.frames.length - 1) { void goto(0); }
      playTimer = setInterval(() => { if (!tl || run === -1) return; if (idx >= tl.frames.length - 1) { stopPlay(); return; } void goto(Math.min(tl.frames.length - 1, idx + 1)); }, 1100);
    };
    (window as any).__timeTravel = { open: () => open(), goto: (i: number) => goto(i), index: () => idx };
  } else { $("ttbtn").style.display = "none"; }
  if ((window as any).__STATIC) { $("live").textContent = "static snapshot"; $("live").style.fontSize = "10px"; $("live").style.opacity = "0.7"; }
  else if (!isServiceView) {
    const live = $("live");
    const connect = () => {
      const ws = new WebSocket(`ws://${location.host}/live`);
      ws.onopen = () => { live.textContent = "● live"; live.style.color = "#5eead4"; };
      ws.onmessage = (ev) => { const msg = JSON.parse(ev.data); if (msg.type === "hello") { if (msg.seq !== seq) location.reload(); } else if (msg.type === "diff") applyLive(msg as LiveUpdate); };
      ws.onclose = () => { live.textContent = "○ reconnecting"; live.style.color = "#94a3b8"; setTimeout(connect, 2000); };
    };
    connect();
  } else {
    // service view: no incremental animation (buildings are aggregates), so a change reloads the aggregated view after a short debounce
    const live = $("live"); let timer: ReturnType<typeof setTimeout> | null = null;
    const connect = () => {
      const ws = new WebSocket(`ws://${location.host}/live`);
      ws.onopen = () => { live.textContent = "● live (reloads on change)"; live.style.color = "#5eead4"; };
      ws.onmessage = (ev) => { const msg = JSON.parse(ev.data); if (msg.type === "diff") { if (timer) clearTimeout(timer); timer = setTimeout(() => location.reload(), 1500); } };
      ws.onclose = () => { live.textContent = "○ reconnecting"; live.style.color = "#94a3b8"; setTimeout(connect, 2000); };
    };
    connect();
  }

  if (!layout.stats.buildings) { const m = document.createElement("div"); m.className = "panel"; m.style.cssText = "left:50%;top:45%;transform:translate(-50%,-50%);text-align:center;max-width:420px;font-size:13px;z-index:5"; m.innerHTML = `<b>Nothing to draw yet</b><div class="k" style="margin-top:6px">No analyzable source files were found${graph.meta.unparsable.length ? ` (${graph.meta.unparsable.length} could not be parsed)` : ""}. Non-code files appear as flat lots, if any. Add or edit a source file and the city will grow live.</div>`; document.body.appendChild(m); }
  addEventListener("resize", resize); resize();
  // ---- frame-rate indicator with auto-degrade: sustained < 24 fps switches to the low-quality mode once (never back, never in automated browsers)
  const fpsEl = document.createElement("div"); fpsEl.id = "fps"; fpsEl.title = "frame rate; click to toggle low-quality mode"; document.body.appendChild(fpsEl);
  let fpsN = 0, fpsT0 = performance.now(), slowSecs = 0, autoLow = false;
  const fpsTick = () => {
    fpsN++; const now = performance.now();
    if (now - fpsT0 < 1000) return;
    const fps = Math.round((fpsN * 1000) / (now - fpsT0)); fpsN = 0; fpsT0 = now;
    const low = !bloomOn;
    fpsEl.textContent = `${fps} fps · ${low ? "low quality" : "high quality"}${autoLow ? " (auto)" : ""}`;
    fpsEl.style.color = fps >= 45 ? "#7dd3c0" : fps >= 24 ? "#c9d4f0" : "#f0c36a";
    slowSecs = fps < 24 && !low ? slowSecs + 1 : 0;
    if (slowSecs >= 3 && !navigator.webdriver) { slowSecs = 0; autoLow = true; const c = $<HTMLInputElement>("l-low"); c.checked = true; c.dispatchEvent(new Event("change")); toast("slow frame rate: switched to <b>low-quality mode</b> (bloom off, 1× pixels). Untick it under Layers to go back."); }
  };
  fpsEl.onclick = () => { const c = $<HTMLInputElement>("l-low"); c.checked = !c.checked; c.dispatchEvent(new Event("change")); autoLow = false; };
  const clock = new THREE.Clock(); let frame = 0, last = 0;
  renderer.setAnimationLoop(() => {
    const t = clock.getElapsedTime(), dt = Math.min(0.1, t - last); last = t; uTime.value = prefs.calm ? 0 : t;
    if (anim) { const k = Math.min(1, (performance.now() - anim.t0) / anim.dur), e = easeInOut(k); camera.position.lerpVectors(anim.p0, anim.p1, e); controls.target.lerpVectors(anim.s0, anim.s1, e); if (k >= 1) anim = null; }
    stepAnim(dt);
    tracer.update(dt);
    fpsTick();
    controls.update(); if ((frame++ & 7) === 0) drawMap();
    // label collision avoidance: every few frames, bigger labels claim screen space first; overlapped ones fade out
    if ((frame & 3) === 1 && labels.length) {
      const W = renderer.domElement.clientWidth, H = renderer.domElement.clientHeight, ppu = H / (2 * Math.tan((camera.fov * Math.PI) / 360));
      const taken: [number, number, number, number][] = [], v = new THREE.Vector3();
      for (const l of [...labels].sort((a, b) => b.scale.y - a.scale.y)) {
        const d = l.position.distanceTo(camera.position); v.copy(l.position).project(camera);
        if (v.z > 1 || Math.abs(v.x) > 1.1 || Math.abs(v.y) > 1.1) { l.userData.keep = 1; continue; }
        const w = l.userData.chars * 0.3 * l.scale.y * ppu / d, h = l.scale.y * 0.5 * ppu / d, x = (v.x * 0.5 + 0.5) * W, y = (0.5 - v.y * 0.5) * H;
        const box: [number, number, number, number] = [x - w / 2, y - h / 2, x + w / 2, y + h / 2];
        const hit = taken.some((t) => box[0] < t[2] && box[2] > t[0] && box[1] < t[3] && box[3] > t[1]);
        l.userData.keep = hit ? 0 : 1; if (!hit) taken.push(box);
      }
    }
    for (const l of labels) { const d = l.position.distanceTo(camera.position), s = l.scale.y; l.userData.vis += (l.userData.keep - l.userData.vis) * 0.2; (l.material as THREE.SpriteMaterial).opacity = sm(s * 5, s * 12, d) * (1 - sm(Math.max(260, span * 1.4), Math.max(520, span * 2.8), d)) * l.userData.vis; } // fade near (too big), far (illegible) and overlapped
    if (bloomOn) composer.render(); else renderer.render(scene, camera);
  });
  (window as any).__cityApi = { tracer, labelInfo: () => labels.map((l) => ({ chars: l.userData.chars, keep: l.userData.keep, vis: +l.userData.vis.toFixed(2), op: +(l.material as THREE.SpriteMaterial).opacity.toFixed(2), h: +l.scale.y.toFixed(2) })), setColorMode: (m: ColorMode) => ctx.setColorMode(m), camera, controls, bounds: world, focus, select: (id: string | null) => ctx.select(id), go: (id: string) => ctx.go(id), filter: (f: Partial<Filter>) => ctx.setFilter({ ...filter, ...f }), color: (m: ColorMode) => ctx.setColorMode(m), layer: (name: keyof typeof api, v: boolean) => api[name](v),
    slot: (id: string) => { const s = slotById.get(id); return s ? { curH: s.curH, tgtH: heightOf(s.e), risk: s.risk, tgtRisk: s.tgtRisk, dying: s.dying, flash: s.flash, rect: s.e.rect } : null; }, liveSeq: () => seq };
  return { stats: layout.stats };
}

/** Everything repo-controlled (paths, names, authors) is untrusted text: escape before it goes into innerHTML. */
const escH = (x: unknown) => String(x).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);

function tipHtml(n: GraphNode, issueScore: Map<string, number>): string {
  const m = n.metrics, r = n.risk;
  const why = r ? r.factors.slice(0, 3).map((f) => `${f.name} ${f.contribution.toFixed(0)}`).join(" · ") : "";
  return `<b>${escH(n.path)}</b><br><span class="k">${escH(n.lang ?? "")} · ${n.role} zone${n.quality === "approximate" ? " · approximate" : ""}</span><br>
    SLOC <b>${m.sloc ?? "?"}</b> · functions <b>${m.functions ?? 0}</b> · max complexity <b>${m.complexity ?? "?"}</b><br>
    imports <b>${m.fanOut ?? 0}</b> · imported by <b>${m.fanIn ?? 0}</b> · commits <b>${m.churnTotal ?? "?"}</b><br>
    ${r ? `risk <b>${r.score}</b> (${r.level})<br><span class="k">${why}</span><br>` : ""}${issueScore.get(n.id) ? `<span class="k">issues severity sum ${issueScore.get(n.id)}</span>` : ""}`;
}

function chipHtml(graph: Graph, layout: Layout, id: string): string {
  const e = layout.world.external[id];
  const users = graph.edges.filter((x) => x.to === id);
  const inferred = users.some((u) => u.confidence === "inferred");
  return `<b>${escH(e.name)}</b><br><span class="k">${e.group}${inferred ? " · inferred from literals/imports" : ""}</span><br>used by <b>${users.length}</b> files<br><span class="k">${users.slice(0, 3).map((u) => escH(u.from)).join("<br>")}${users.length > 3 ? "<br>…" : ""}</span>`;
}

main().catch((e) => { $("loadmsg").textContent = `failed: ${e}`; console.error(e); });
