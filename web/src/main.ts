import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Graph, GraphNode } from "../../src/types";
import type { Layout } from "../../src/layout/layout";
import { EXT_COLORS, SERVICE_HUES, nodeColor, zoneColors } from "./palette";
import { makeBuildingMaterial, windowGrid } from "./buildingMaterial";
import { makeComposer, makeMotes, makeSky } from "./effects";
import { buildConnections } from "./roads";
import { makeBeacons, makeDamage, type Beacon, type Emitter } from "./damage";
import { initFilters, initMinimap, initSearch, initTop10, renderDetail, type ColorMode, type Filter, type UiCtx } from "./ui";

const OWNER_COLORS = ["#38bdf8", "#34d399", "#c084fc", "#f472b6", "#818cf8", "#2dd4bf", "#a3e635", "#22d3ee"]; // no amber/red: reserved for risk
const LANG_COLORS: Record<string, string> = { python: "#60a5fa", sql: "#c084fc", shell: "#34d399", swift: "#f472b6", typescript: "#22d3ee", javascript: "#a3e635" };
const hashStr = (s: string) => { let h = 2166136261; for (const ch of s) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return h >>> 0; };
const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const setProgress = (p: number, msg: string) => { $("prog").style.width = `${p * 100}%`; $("loadmsg").textContent = msg; };

async function main() {
  setProgress(0.1, "fetching graph");
  const [graph, layout] = await Promise.all([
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
  const camera = new THREE.PerspectiveCamera(48, 1, 0.5, 4000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.08; controls.maxPolarAngle = Math.PI * 0.48;
  const uTime = { value: 0 };

  scene.add(new THREE.HemisphereLight("#7f9bff", "#101830", 1.25));
  const sun = new THREE.DirectionalLight("#b9c7ff", 1.3); sun.position.set(-60, 120, 40); scene.add(sun);

  const colors = zoneColors(graph);
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const city = layout.bounds, world = layout.world.bounds;
  const wcx = world.x + world.w / 2, wcz = world.z + world.d / 2, span = Math.max(world.w, world.d);
  scene.add(makeSky(span * 6));

  // ground (dark, subtle)
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(span * 14, span * 14), new THREE.MeshStandardMaterial({ color: "#070b18", roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(wcx, -0.02, wcz); scene.add(ground);
  const grid = new THREE.GridHelper(span * 14, 140, "#152445", "#0d1730"); grid.position.set(wcx, -0.01, wcz); scene.add(grid);

  // ---- districts ---------------------------------------------------------------------
  const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0);
  const districts = Object.entries(layout.entries).filter(([, e]) => e.kind === "zone" || e.kind === "district");
  const plates = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 0.95 }), districts.length);
  const lines: number[] = [], lineCols: number[] = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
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
  scene.add(plates);
  const lg = new THREE.BufferGeometry();
  lg.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3)); lg.setAttribute("color", new THREE.Float32BufferAttribute(lineCols, 3));
  scene.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true })));

  // ---- issues per file (damage) ---------------------------------------------------------
  const issueScore = new Map<string, number>();
  for (const is of graph.issues) {
    if (is.source === "todo") continue; // debt markers feed risk, not visible damage
    const n = nodeById.get(is.nodeId);
    const fileId = n?.kind === "function" ? n.parent! : is.nodeId;
    issueScore.set(fileId, (issueScore.get(fileId) ?? 0) + is.severity);
  }

  const isServiceView = (layout as any).view === "service";
  if (isServiceView) for (const [fid, v] of [...issueScore]) { const sv = nodeById.get(fid)?.service; if (sv) issueScore.set(`service:${sv}`, (issueScore.get(`service:${sv}`) ?? 0) + v); }

  // ---- buildings ------------------------------------------------------------------------
  const bEntries = Object.entries(layout.entries).filter(([, e]) => e.kind === "building");
  const aEntries = Object.entries(layout.entries).filter(([, e]) => e.kind === "archive");
  const { material: bMat, uniforms: bU } = makeBuildingMaterial();
  const bGeo = box.clone();
  const N = bEntries.length;
  const aInfo = new THREE.InstancedBufferAttribute(new Float32Array(N * 4), 4), aDmg = new THREE.InstancedBufferAttribute(new Float32Array(N * 2), 2);
  const aGrid = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3), aDim = new THREE.InstancedBufferAttribute(new Float32Array(N * 3), 3);
  bGeo.setAttribute("aInfo", aInfo); bGeo.setAttribute("aDmg", aDmg); bGeo.setAttribute("aGrid", aGrid); bGeo.setAttribute("aDim", aDim);
  const buildings = new THREE.InstancedMesh(bGeo, bMat, N);
  const archive = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 1, color: "#475569" }), Math.max(1, aEntries.length));
  archive.count = aEntries.length; archive.visible = false;

  const edgeGeo = new THREE.BufferGeometry();
  const edgeMat = new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85 });
  scene.add(new THREE.LineSegments(edgeGeo, edgeMat));
  let edgePos: number[] = [], edgeCol: number[] = [];
  const ec = new THREE.Color();
  const pushEdges = (x: number, y: number, z: number, w: number, h: number, d: number, col: THREE.Color) => {
    const X = [x, x + w], Y = [y, y + h], Z = [z, z + d];
    const seg = (a: number[], b: number[]) => { edgePos.push(...a, ...b); edgeCol.push(col.r, col.g, col.b, col.r, col.g, col.b); };
    for (const yy of Y) { seg([X[0], yy, Z[0]], [X[1], yy, Z[0]]); seg([X[1], yy, Z[0]], [X[1], yy, Z[1]]); seg([X[1], yy, Z[1]], [X[0], yy, Z[1]]); seg([X[0], yy, Z[1]], [X[0], yy, Z[0]]); }
    for (const xx of X) for (const zz of Z) seg([xx, Y[0], zz], [xx, Y[1], zz]);
  };

  let heightMode: "sloc" | "complexity" = "sloc";
  let colorMode: ColorMode = "zone";
  let filter: Filter = { lang: "", risk: "all", recent: 0, author: "" };
  const refTime = graph.meta.git?.refTime ?? 0;
  const maxChurn = Math.max(1, ...graph.nodes.map((n) => n.metrics.churn30d ?? 0));
  const passes = (n: GraphNode) => {
    if (filter.lang && n.lang !== filter.lang) return false;
    if (filter.risk !== "all" && (n.risk?.score ?? 0) < graph.meta.risk!.bands[filter.risk]) return false;
    if (filter.recent && !(n.metrics.lastCommit && Date.parse(String(n.metrics.lastCommit)) / 1000 >= refTime - filter.recent * 86400)) return false;
    if (filter.author && !n.owners?.some((o) => o.name === filter.author)) return false;
    return true;
  };
  const colorOf = (n: GraphNode): string => {
    if (colorMode === "owner") return n.owners?.[0] ? OWNER_COLORS[hashStr(n.owners[0].name) % OWNER_COLORS.length] : "#475569";
    if (colorMode === "churn") return "#" + new THREE.Color("#25406e").lerp(new THREE.Color("#ff4fd8"), Math.pow((n.metrics.churn30d ?? 0) / maxChurn, 0.7)).getHexString();
    if (colorMode === "language") return LANG_COLORS[n.lang ?? ""] ?? "#94a3b8";
    return nodeColor(n, graph, colors);
  };
  let emitters: Emitter[] = [], beacons: Beacon[] = [];
  const placeBuildings = () => {
    emitters = []; beacons = [];
    bEntries.forEach(([id, e], i) => {
      const n = nodeById.get(id)!;
      const h = (heightMode === "sloc" ? e.h : e.hComplexity) ?? 1;
      const { x, z, w, d } = e.rect;
      m4.compose(new THREE.Vector3(x + w / 2, 0.1, z + d / 2), q, new THREE.Vector3(w, h, d));
      buildings.setMatrixAt(i, m4);
      const base = colorOf(n), on = passes(n);
      c.set(base).multiplyScalar((0.62 + Math.min(0.4, h / 60)) * (on ? 1 : 0.14)); buildings.setColorAt(i, c);
      const risk = on ? (n.risk?.score ?? 0) / 100 : 0, dmg = on ? issueScore.get(id) ?? 0 : 0;
      const grid = windowGrid(w, h, d, on ? n.metrics.functions ?? 0 : 0);
      const seed = ((i * 2654435761) >>> 0) / 4294967296;
      aInfo.setXYZW(i, grid.pLit, risk, seed, 0);
      aDmg.setXY(i, Math.min(0.6, dmg / 14), Math.min(0.4, dmg / 20));
      aGrid.setXYZ(i, grid.colsX, grid.colsZ, grid.floors);
      aDim.setXYZ(i, w, h, d);
      ec.set(base).lerp(new THREE.Color("#ffffff"), 0.4).multiplyScalar(on ? 1.1 : 0.25);
      // risk tint on the neon outline: watch = faint amber, high = strong amber, critical = red (amber/red are reserved for risk)
      const bands = graph.meta.risk!.bands;
      if (risk * 100 >= bands.critical) ec.lerp(new THREE.Color("#ff2a1a"), 0.95).multiplyScalar(1.6);
      else if (risk * 100 >= bands.high) ec.lerp(new THREE.Color("#ff6a1a"), 0.9).multiplyScalar(1.5);
      else if (risk * 100 >= bands.watch) ec.lerp(new THREE.Color("#ffb020"), 0.35);
      pushEdges(x, 0.1, z, w, h, d, ec);
      if (dmg >= 3) emitters.push({ x: x + w / 2, y: 0.1 + h, z: z + d / 2, sev: dmg });
      if (risk >= graph.meta.risk!.bands.high / 100 && n.role === "product") beacons.push({ x: x + w / 2, y: 0.1 + h, z: z + d / 2, risk });
    });
    for (const a of [aInfo, aDmg, aGrid, aDim]) a.needsUpdate = true;
    buildings.instanceMatrix.needsUpdate = true; buildings.instanceColor!.needsUpdate = true;
    edgeGeo.setAttribute("position", new THREE.Float32BufferAttribute(edgePos, 3)); edgeGeo.setAttribute("color", new THREE.Float32BufferAttribute(edgeCol, 3));
    edgePos = []; edgeCol = [];
  };
  placeBuildings();
  aEntries.forEach(([, e], i) => {
    m4.compose(new THREE.Vector3(e.rect.x + e.rect.w / 2, 0.1, e.rect.z + e.rect.d / 2), q, new THREE.Vector3(e.rect.w, 0.35, e.rect.d));
    archive.setMatrixAt(i, m4);
  });
  scene.add(buildings, archive);

  // ---- damage + beacons + ambience ------------------------------------------------------------
  let damage = makeDamage(emitters, uTime);
  let beacon = makeBeacons(beacons, uTime);
  const fx = new THREE.Group(); fx.add(damage.smoke, damage.sparks, beacon); scene.add(fx);
  const motes = makeMotes({ x: city.x, z: city.z, w: city.w, d: city.d }, uTime); scene.add(motes);

  // ---- roads, bridges, outer island ---------------------------------------------------------
  const conn = buildConnections(graph, layout, uTime);
  scene.add(conn.island, ...Object.values(conn.groups));

  // ---- labels -----------------------------------------------------------------------------
  const labels: THREE.Sprite[] = [];
  const sm = (a: number, b: number, x: number) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
  const label = (text: string, x: number, z: number, height: number, color: string, y0: number) => {
    const cv = document.createElement("canvas"); cv.width = 512; cv.height = 96;
    const ctx = cv.getContext("2d")!; ctx.font = "600 52px -apple-system, Segoe UI, sans-serif"; ctx.fillStyle = color; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.shadowColor = "#000"; ctx.shadowBlur = 8; ctx.fillText(text, 256, 48);
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false }));
    spr.scale.set(height * 5.33, height, 1); spr.position.set(x, y0 + height * 0.8 + 1, z); scene.add(spr); labels.push(spr);
  };
  const maxH = (id: string) => { let h = 0; for (const [k, v] of bEntries) { const p = nodeById.get(k)?.path ?? k; if (p.startsWith(id + "/") || p === id) h = Math.max(h, v.h ?? 0); } return h; };
  for (const [id, e] of districts) {
    if (e.depth > 1) continue;
    const hgt = Math.min(e.depth === 0 ? 5 : 3, Math.max(0, e.rect.w * (e.depth === 0 ? 0.11 : 0.09)));
    if (hgt < 1.1) continue;
    const col = new THREE.Color(colors.get(id.split("/")[0]) ?? "#94a3b8").lerp(new THREE.Color("#ffffff"), 0.4).getStyle();
    label(id.split("/").pop()!, e.rect.x + e.rect.w / 2, e.rect.z + e.rect.d / 2, hgt, col, maxH(id));
  }

  // ---- post-processing ---------------------------------------------------------------------
  const { composer, bloom } = makeComposer(renderer, scene, camera);
  let bloomOn = true;

  const ccx = city.x + city.w / 2, ccz = city.z + city.d / 2;
  camera.position.set(ccx - span * 0.22, span * 0.50, ccz + span * 0.62);
  controls.target.set(ccx - span * 0.03, 0, ccz - span * 0.02); controls.update();
  /** jump the camera to a layout entry (used by screenshots now; search/fly-to in M6) */
  const focus = (id: string, dist = 0) => {
    const e = layout.entries[id] ?? layout.world.external[id];
    if (!e) return false;
    const cx = e.rect.x + e.rect.w / 2, cz = e.rect.z + e.rect.d / 2, h = (e as any).h ?? 4, r = dist || Math.max(e.rect.w, e.rect.d) * 1.6 + 12;
    controls.target.set(cx, h * 0.45, cz); camera.position.set(cx - r * 0.45, h * 0.45 + r * 0.55, cz + r * 0.85); controls.update(); return true;
  };

  // ---- hover ---------------------------------------------------------------------------------
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(2, 2);
  const tip = $("tip");
  canvas.addEventListener("pointermove", (ev) => {
    mouse.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
    ray.setFromCamera(mouse, camera);
    const hit = ray.intersectObject(buildings)[0], chip = conn.island.visible ? ray.intersectObject(conn.chips)[0] : undefined;
    const pick = hit && (!chip || hit.distance < chip.distance) ? "b" : chip ? "c" : "";
    if (!pick) { tip.style.display = "none"; return; }
    tip.style.display = "block"; tip.style.left = `${ev.clientX + 14}px`; tip.style.top = `${ev.clientY + 14}px`;
    tip.innerHTML = pick === "b" ? tipHtml(nodeById.get(bEntries[hit!.instanceId!][0])!, issueScore) : chipHtml(graph, layout, conn.chipIds[chip!.instanceId!]);
  });

  // ---- camera animation, selection, UI --------------------------------------------------------
  let anim: { t0: number; dur: number; p0: THREE.Vector3; p1: THREE.Vector3; s0: THREE.Vector3; s1: THREE.Vector3 } | null = null;
  const flyTo = (target: THREE.Vector3, dist: number) => {
    const dir = new THREE.Vector3(-0.45, 0.55, 0.85).normalize();
    anim = { t0: performance.now(), dur: 950, p0: camera.position.clone(), p1: target.clone().add(dir.multiplyScalar(dist)), s0: controls.target.clone(), s1: target.clone() };
  };
  const resolve = (id: string) => {
    let n = nodeById.get(id);
    if (n?.kind === "function") n = nodeById.get(n.parent!);
    if (!n) return null;
    const ext = layout.world.external[n.id];
    if (ext) return { x: ext.rect.x + ext.rect.w / 2, z: ext.rect.z + ext.rect.d / 2, y: ext.h / 2, dist: 22, rect: ext.rect, h: ext.h };
    const e = layout.entries[n.id] ?? (n.service ? layout.entries[`service:${n.service}`] : undefined);
    if (!e) return null;
    const h = e.kind === "building" ? (heightMode === "sloc" ? e.h : e.hComplexity) ?? 1 : 0;
    return { x: e.rect.x + e.rect.w / 2, z: e.rect.z + e.rect.d / 2, y: h * 0.45, dist: e.kind === "building" ? Math.max(e.rect.w, e.rect.d) * 2.2 + h * 0.9 + 14 : Math.min(150, Math.max(e.rect.w, e.rect.d) * 1.15 + 10), rect: e.rect, h };
  };
  const selMat = new THREE.LineBasicMaterial({ color: new THREE.Color("#ffffff").multiplyScalar(2.2) });
  const selLines = new THREE.LineSegments(new THREE.BufferGeometry(), selMat); selLines.visible = false; scene.add(selLines);
  let selected: string | null = null;
  const ctx: UiCtx = {
    graph, layout, nodeById,
    go: (id) => { const r = resolve(id); if (r) flyTo(new THREE.Vector3(r.x, r.y, r.z), r.dist); ctx.select(nodeById.get(id)?.kind === "function" ? id : id); },
    select: (id) => {
      selected = id; renderDetail(ctx, id);
      const r = id ? resolve(id) : null;
      if (!r) { selLines.visible = false; return; }
      const { x, z, w, d } = r.rect, h = r.h || 0.4, y0 = 0.1, pts: number[] = [];
      const X = [x, x + w], Z = [z, z + d], Y = [y0, y0 + h + 0.3];
      for (const yy of Y) for (const [a, b] of [[[X[0], Z[0]], [X[1], Z[0]]], [[X[1], Z[0]], [X[1], Z[1]]], [[X[1], Z[1]], [X[0], Z[1]]], [[X[0], Z[1]], [X[0], Z[0]]]]) pts.push(a[0], yy, a[1], b[0], yy, b[1]);
      if (r.h) for (const xx of X) for (const zz of Z) pts.push(xx, Y[0], zz, xx, Y[1], zz);
      selLines.geometry.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3)); selLines.visible = true;
    },
    setFilter: (f) => { filter = f; placeBuildings(); rebuildFx(); },
    setColorMode: (m) => { colorMode = m; placeBuildings(); rebuildFx(); drawMap(); },
    tour: () => {
      const ids = graph.nodes.filter((n) => n.kind === "file" && n.role === "product" && n.risk).sort((a, b) => b.risk!.score - a.risk!.score).slice(0, 10).map((n) => n.id);
      let i = 0; const step = () => { if (i >= ids.length || tourStop) return; ctx.go(ids[i++]); setTimeout(step, 4200); };
      tourStop = false; step();
    },
  };
  let tourStop = false;
  const rebuildFx = () => { fx.remove(damage.smoke, damage.sparks, beacon); damage = makeDamage(emitters, uTime); beacon = makeBeacons(beacons, uTime); fx.add(damage.smoke, damage.sparks, beacon); };

  // click selects; double-click flies; click on empty ground selects the district under the cursor
  let down = { x: 0, y: 0 };
  canvas.addEventListener("pointerdown", (e) => { down = { x: e.clientX, y: e.clientY }; tourStop = true; anim = null; });
  const pickAt = (ev: MouseEvent): string | null => {
    mouse.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1); ray.setFromCamera(mouse, camera);
    const hit = ray.intersectObject(buildings)[0], chip = conn.island.visible ? ray.intersectObject(conn.chips)[0] : undefined;
    if (hit && (!chip || hit.distance < chip.distance)) return bEntries[hit.instanceId!][0];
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

  // ---- HUD, layers, legend ---------------------------------------------------------------------
  const m = graph.meta;
  const nHigh = graph.nodes.filter((n) => n.kind === "file" && n.role === "product" && n.risk && n.risk.level !== "healthy" && n.risk.level !== "watch").length;
  $("hud").innerHTML = `<h1>${m.repo.toUpperCase()}</h1><div class="sub">${layout.stats.buildings} buildings · ${layout.stats.districts} districts<br>${layout.world.roads.filter((r) => r.cls === "product").length} roads · ${layout.world.bridges.length} bridges · ${nHigh} high-risk product files<br>commit ${m.commit?.slice(0, 8) ?? "n/a"} · ${isServiceView ? "service" : "file"}-level view</div>
    <button id="viewtoggle" style="margin:4px 0 6px;background:#12203f;color:#cfe;border:1px solid #2a4a8a;border-radius:5px;padding:3px 8px;cursor:pointer"></button>
    <details><summary>Layers</summary>
    ${[["l-roads", "roads (product import coupling)", true], ["l-tests", "roads from tests", false], ["l-aux", "roads from scripts / audit", false], ["l-bridges", "bridges: third-party + runtime systems", true], ["l-std", "bridges: standard library", false],
      ["l-island", "outer island", true], ["l-damage", "damage (smoke, sparks) + beacons", true], ["l-heat", "risk heat-map", false], ["l-arch", "non-code (archive) lots", false], ["l-cx", "height = complexity (default: size)", false], ["l-low", "low-quality mode", false]]
      .map(([id, t, on]) => `<label><input type="checkbox" id="${id}" ${on ? "checked" : ""}> ${t}</label>`).join("")}</details>`;
  const vt = $("viewtoggle"); vt.textContent = isServiceView ? "view: service-level  ⇄  switch to file-level" : "view: file-level  ⇄  switch to service-level";
  vt.onclick = () => { const u = new URL(location.href); u.searchParams.set("view", isServiceView ? "file" : "service"); location.href = u.toString(); };
  const on = (id: string, fn: (v: boolean) => void) => { $<HTMLInputElement>(id).onchange = (e) => fn((e.target as HTMLInputElement).checked); };
  const resize = () => { renderer.setSize(innerWidth, innerHeight, false); composer.setSize(innerWidth, innerHeight); bloom.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  const api = {
    roads: (v: boolean) => (conn.groups.roadsProduct.visible = v), tests: (v: boolean) => (conn.groups.roadsTests.visible = v), aux: (v: boolean) => (conn.groups.roadsAux.visible = v),
    bridges: (v: boolean) => (conn.groups.bridgesPrimary.visible = v), std: (v: boolean) => (conn.groups.bridgesStdlib.visible = v), island: (v: boolean) => (conn.island.visible = v),
    damage: (v: boolean) => (fx.visible = v), heat: (v: boolean) => (bU.uHeat.value = v ? 1 : 0), arch: (v: boolean) => (archive.visible = v),
    cx: (v: boolean) => { heightMode = v ? "complexity" : "sloc"; placeBuildings(); fx.remove(damage.smoke, damage.sparks, beacon); damage = makeDamage(emitters, uTime); beacon = makeBeacons(beacons, uTime); fx.add(damage.smoke, damage.sparks, beacon); },
    low: (v: boolean) => { bloomOn = !v; bU.uSway.value = v ? 0 : 1; motes.visible = !v; renderer.setPixelRatio(v ? 1 : Math.min(devicePixelRatio, 2)); resize(); },
  };
  on("l-roads", api.roads); on("l-tests", api.tests); on("l-aux", api.aux); on("l-bridges", api.bridges); on("l-std", api.std); on("l-island", api.island);
  on("l-damage", api.damage); on("l-heat", api.heat); on("l-arch", api.arch); on("l-cx", api.cx); on("l-low", api.low);

  const svc = m.services.map((s, i) => `<div><i style="background:${SERVICE_HUES[i % SERVICE_HUES.length]}"></i>${s}</div>`).join("");
  $("legend").innerHTML = `<details open><summary>Legend</summary><b>Product subsystems</b>${svc}<b style="display:block;margin-top:6px">Other zones</b>`
    + m.zones.filter((z) => z.files > 0 && z.role !== "product").map((z) => `<div><i style="background:${colors.get(z.id)}"></i>${z.id} <span style="opacity:.5">${z.role}</span></div>`).join("")
    + `<b style="display:block;margin-top:6px">Outer island</b><div><i style="background:${EXT_COLORS.system}"></i>runtime systems (inferred)</div><div><i style="background:${EXT_COLORS.thirdparty}"></i>third-party packages</div>`
    + `<b style="display:block;margin-top:6px">Risk &amp; damage</b><div><i style="background:#ffa01f"></i>amber windows = watch</div><div><i style="background:#ff2a1a"></i>red windows, lean, beacon = high</div><div><i style="background:#555c70"></i>dark/flickering windows, smoke, sparks = issues</div>`
    + `<div style="opacity:.55;margin-top:4px">${isServiceView ? "building = service (own files)" : "building = file"} · height ∝ √SLOC · lit windows ≈ functions<br>roads = import coupling (exact); faint bridges = inferred<br>tests/aux drawn at reduced scale</div></details>`;

  $("hud").appendChild($("filters"));
  initSearch(ctx); initTop10(ctx); initFilters(ctx);
  const drawMapState = initMinimap(ctx, (n) => colorOf(n), (x, z) => flyTo(new THREE.Vector3(x, 0, z), span * 0.45));
  const drawMap = () => drawMapState(camera.position, controls.target);
  addEventListener("resize", resize); resize();
  const clock = new THREE.Clock(); let frame = 0;
  renderer.setAnimationLoop(() => {
    uTime.value = clock.getElapsedTime();
    if (anim) { const k = Math.min(1, (performance.now() - anim.t0) / anim.dur), e = easeInOut(k); camera.position.lerpVectors(anim.p0, anim.p1, e); controls.target.lerpVectors(anim.s0, anim.s1, e); if (k >= 1) anim = null; }
    controls.update(); if ((frame++ & 7) === 0) drawMap();
    for (const l of labels) { const d = l.position.distanceTo(camera.position), s = l.scale.y; (l.material as THREE.SpriteMaterial).opacity = sm(s * 5, s * 12, d) * (1 - sm(260, 520, d)); } // fade near (too big) and far (illegible)
    if (bloomOn) composer.render(); else renderer.render(scene, camera);
  });
  (window as any).__cityApi = { camera, controls, bounds: world, focus, select: (id: string | null) => ctx.select(id), go: (id: string) => ctx.go(id), filter: (f: Partial<Filter>) => ctx.setFilter({ ...filter, ...f }), color: (m: ColorMode) => ctx.setColorMode(m), layer: (name: keyof typeof api, v: boolean) => api[name](v) };
  return { stats: layout.stats };
}

function tipHtml(n: GraphNode, issueScore: Map<string, number>): string {
  const m = n.metrics, r = n.risk;
  const why = r ? r.factors.slice(0, 3).map((f) => `${f.name} ${f.contribution.toFixed(0)}`).join(" · ") : "";
  return `<b>${n.path}</b><br><span class="k">${n.lang ?? ""} · ${n.role} zone${n.quality === "approximate" ? " · approximate" : ""}</span><br>
    SLOC <b>${m.sloc ?? "?"}</b> · functions <b>${m.functions ?? 0}</b> · max complexity <b>${m.complexity ?? "?"}</b><br>
    imports <b>${m.fanOut ?? 0}</b> · imported by <b>${m.fanIn ?? 0}</b> · commits <b>${m.churnTotal ?? "?"}</b><br>
    ${r ? `risk <b>${r.score}</b> (${r.level})<br><span class="k">${why}</span><br>` : ""}${issueScore.get(n.id) ? `<span class="k">issues severity sum ${issueScore.get(n.id)}</span>` : ""}`;
}

function chipHtml(graph: Graph, layout: Layout, id: string): string {
  const e = layout.world.external[id];
  const users = graph.edges.filter((x) => x.to === id);
  const inferred = users.some((u) => u.confidence === "inferred");
  return `<b>${e.name}</b><br><span class="k">${e.group}${inferred ? " · inferred from literals/imports" : ""}</span><br>used by <b>${users.length}</b> files<br><span class="k">${users.slice(0, 3).map((u) => u.from).join("<br>")}${users.length > 3 ? "<br>…" : ""}</span>`;
}

main().catch((e) => { $("loadmsg").textContent = `failed: ${e}`; console.error(e); });
