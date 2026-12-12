import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { Graph, GraphNode } from "../../src/types";
import type { Layout, LayoutEntry } from "../../src/layout/layout";

/* ---------- palette: color = zone/layer. Amber/red is reserved for risk (not used here). ---------- */
const ROLE_COLOR: Record<string, string> = { product: "#38bdf8", tests: "#34d399" };
const AUX_COLORS = ["#a78bfa", "#94a3b8", "#7dd3fc", "#c4b5fd", "#cbd5e1", "#93c5fd"];
export function zoneColors(g: Graph): Map<string, string> {
  const m = new Map<string, string>();
  let i = 0;
  for (const z of g.meta.zones) m.set(z.id, ROLE_COLOR[z.role] ?? AUX_COLORS[i++ % AUX_COLORS.length]);
  return m;
}

/** Inside product zones, each service/subsystem gets its own cool hue so districts stay distinguishable (layer = subsystem). */
const SERVICE_HUES = ["#38bdf8", "#22d3ee", "#60a5fa", "#2dd4bf", "#818cf8", "#67e8f9", "#38bdf8", "#5eead4", "#7dd3fc", "#a5b4fc", "#06b6d4"];
export function nodeColor(n: GraphNode, g: Graph, zc: Map<string, string>): string {
  if (n.role === "product" && n.service) {
    const i = g.meta.services.indexOf(n.service);
    if (i >= 0) return SERVICE_HUES[i % SERVICE_HUES.length];
  }
  return zc.get(n.zone ?? "") ?? "#64748b";
}

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const setProgress = (p: number, msg: string) => { $("prog").style.width = `${p * 100}%`; $("loadmsg").textContent = msg; };

async function main() {
  setProgress(0.1, "fetching graph");
  const [graph, layout] = await Promise.all([
    fetch("/api/graph").then((r) => r.json() as Promise<Graph>),
    fetch("/api/layout").then((r) => r.json() as Promise<Layout>),
  ]);
  setProgress(0.5, "building city");
  const city = buildCity(graph, layout);
  setProgress(1, "ready");
  setTimeout(() => { $("loading").style.opacity = "0"; setTimeout(() => $("loading").remove(), 700); }, 150);
  (window as any).__city = { ready: true, stats: city.stats };
}

function buildCity(graph: Graph, layout: Layout) {
  const canvas = $<HTMLCanvasElement>("c");
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  const scene = new THREE.Scene();
  scene.background = new THREE.Color("#05070d");
  scene.fog = new THREE.FogExp2("#060a16", 0.0028);
  const camera = new THREE.PerspectiveCamera(48, 1, 0.5, 2000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true; controls.dampingFactor = 0.08; controls.maxPolarAngle = Math.PI * 0.48;

  scene.add(new THREE.HemisphereLight("#8fa8ff", "#141a30", 1.6));
  const sun = new THREE.DirectionalLight("#cdd8ff", 1.6); sun.position.set(-60, 120, 40); scene.add(sun);

  const colors = zoneColors(graph);
  const nodeById = new Map(graph.nodes.map((n) => [n.id, n]));
  const { bounds } = layout;
  const cx = bounds.x + bounds.w / 2, cz = bounds.z + bounds.d / 2;

  // ground
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(bounds.w * 3, bounds.d * 3), new THREE.MeshStandardMaterial({ color: "#070b16", roughness: 1 }));
  ground.rotation.x = -Math.PI / 2; ground.position.set(cx, -0.02, cz); scene.add(ground);
  const grid = new THREE.GridHelper(Math.max(bounds.w, bounds.d) * 3, 24, "#12203a", "#0c1428"); grid.position.set(cx, -0.01, cz); scene.add(grid);

  // districts: flat plates + outline lines
  const box = new THREE.BoxGeometry(1, 1, 1); box.translate(0, 0.5, 0);
  const districts = Object.entries(layout.entries).filter(([, e]) => e.kind === "zone" || e.kind === "district");
  const plates = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 0.95, metalness: 0 }), districts.length);
  const lines: number[] = [], lineCols: number[] = [];
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  districts.forEach(([id, e], i) => {
    const zone = id.split("/")[0];
    c.set(colors.get(zone) ?? "#64748b").multiplyScalar(e.kind === "zone" ? 0.16 : 0.1 + 0.012 * e.depth);
    const h = 0.05 + 0.03 * e.depth;
    m4.compose(new THREE.Vector3(e.rect.x + e.rect.w / 2, 0, e.rect.z + e.rect.d / 2), q, new THREE.Vector3(e.rect.w, h, e.rect.d));
    plates.setMatrixAt(i, m4); plates.setColorAt(i, c);
    const y = h + 0.02, { x, z, w, d } = e.rect;
    const lc = new THREE.Color(colors.get(zone) ?? "#64748b").multiplyScalar(e.kind === "zone" ? 1.0 : 0.5);
    for (const [ax, az, bx, bz] of [[x, z, x + w, z], [x + w, z, x + w, z + d], [x + w, z + d, x, z + d], [x, z + d, x, z]]) {
      lines.push(ax, y, az, bx, y, bz); lineCols.push(lc.r, lc.g, lc.b, lc.r, lc.g, lc.b);
    }
  });
  scene.add(plates);
  const lg = new THREE.BufferGeometry();
  lg.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
  lg.setAttribute("color", new THREE.Float32BufferAttribute(lineCols, 3));
  scene.add(new THREE.LineSegments(lg, new THREE.LineBasicMaterial({ vertexColors: true })));

  // buildings (code files) and archive lots: instanced
  const bEntries = Object.entries(layout.entries).filter(([, e]) => e.kind === "building");
  const aEntries = Object.entries(layout.entries).filter(([, e]) => e.kind === "archive");
  const bMat = new THREE.MeshStandardMaterial({ roughness: 0.55, metalness: 0.15 });
  const buildings = new THREE.InstancedMesh(box, bMat, bEntries.length);
  const archive = new THREE.InstancedMesh(box, new THREE.MeshStandardMaterial({ roughness: 1, color: "#475569" }), aEntries.length);
  archive.visible = false;
  let heightMode: "sloc" | "complexity" = "sloc";
  // crisp neon-ish edge lines on every building (merged into one draw call, rebuilt when heights change)
  const edgeGeo = new THREE.BufferGeometry();
  let edgePos: number[] = [], edgeCol: number[] = [];
  const ec = new THREE.Color();
  const pushEdges = (x: number, y: number, z: number, w: number, h: number, d: number, col: string) => {
    ec.set(col).lerp(new THREE.Color("#ffffff"), 0.35);
    const X = [x, x + w], Y = [y, y + h], Z = [z, z + d];
    const seg = (a: number[], b: number[]) => { edgePos.push(...a, ...b); edgeCol.push(ec.r, ec.g, ec.b, ec.r, ec.g, ec.b); };
    for (const yy of Y) { seg([X[0], yy, Z[0]], [X[1], yy, Z[0]]); seg([X[1], yy, Z[0]], [X[1], yy, Z[1]]); seg([X[1], yy, Z[1]], [X[0], yy, Z[1]]); seg([X[0], yy, Z[1]], [X[0], yy, Z[0]]); }
    for (const xx of X) for (const zz of Z) seg([xx, Y[0], zz], [xx, Y[1], zz]);
  };
  scene.add(new THREE.LineSegments(edgeGeo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.55 })));
  const placeBuildings = () => {
    bEntries.forEach(([id, e], i) => {
      const n = nodeById.get(id)!;
      const h = (heightMode === "sloc" ? e.h : e.hComplexity) ?? 1;
      m4.compose(new THREE.Vector3(e.rect.x + e.rect.w / 2, 0.1, e.rect.z + e.rect.d / 2), q, new THREE.Vector3(e.rect.w, h, e.rect.d));
      buildings.setMatrixAt(i, m4);
      // lightness varies slightly with size so neighbours are distinguishable; hue = zone
      const base = nodeColor(n, graph, colors);
      c.set(base).multiplyScalar(0.7 + Math.min(0.5, h / 50));
      buildings.setColorAt(i, c);
      pushEdges(e.rect.x, 0.1, e.rect.z, e.rect.w, h, e.rect.d, base);
    });
    buildings.instanceMatrix.needsUpdate = true; buildings.instanceColor!.needsUpdate = true;
    edgeGeo.setAttribute("position", new THREE.Float32BufferAttribute(edgePos, 3));
    edgeGeo.setAttribute("color", new THREE.Float32BufferAttribute(edgeCol, 3));
    edgePos = []; edgeCol = [];
  };
  placeBuildings();
  aEntries.forEach(([, e], i) => {
    m4.compose(new THREE.Vector3(e.rect.x + e.rect.w / 2, 0.1, e.rect.z + e.rect.d / 2), q, new THREE.Vector3(e.rect.w, 0.35, e.rect.d));
    archive.setMatrixAt(i, m4);
  });
  scene.add(buildings, archive);

  // labels: billboard sprites above the north edge of zones and first-level districts, sized to fit
  const label = (text: string, x: number, z: number, height: number, color: string, y0: number) => {
    const cv = document.createElement("canvas"); cv.width = 512; cv.height = 96;
    const ctx = cv.getContext("2d")!; ctx.font = "600 52px -apple-system, Segoe UI, sans-serif"; ctx.fillStyle = color; ctx.textAlign = "center"; ctx.textBaseline = "middle";
    ctx.shadowColor = "#000"; ctx.shadowBlur = 8; ctx.fillText(text, 256, 48);
    const tex = new THREE.CanvasTexture(cv); tex.anisotropy = 4;
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    spr.scale.set(height * 5.33, height, 1); spr.position.set(x, y0 + height * 0.8 + 1, z); scene.add(spr);
  };
  const maxH = (id: string) => { let h = 0; for (const [k, v] of bEntries) if (k.startsWith(id === "." ? "" : id + "/")) h = Math.max(h, v.h ?? 0); return h; };
  for (const [id, e] of districts) {
    if (e.depth > 1) continue;
    const name = id.split("/").pop()!;
    const hgt = Math.min(e.depth === 0 ? 5 : 3, Math.max(0, e.rect.w * (e.depth === 0 ? 0.11 : 0.09)));
    if (hgt < 1.1) continue;
    const col = new THREE.Color(colors.get(id.split("/")[0]) ?? "#94a3b8").lerp(new THREE.Color("#ffffff"), 0.4).getStyle();
    label(name, e.rect.x + e.rect.w / 2, e.rect.z + e.rect.d / 2, hgt, col, maxH(id));
  }

  // camera framing
  const span = Math.max(bounds.w, bounds.d);
  camera.position.set(cx - span * 0.42, span * 0.58, cz + span * 0.7);
  controls.target.set(cx, 0, cz); controls.update();

  // hover: raycast against instanced buildings
  const ray = new THREE.Raycaster(), mouse = new THREE.Vector2(2, 2);
  const tip = $("tip");
  canvas.addEventListener("pointermove", (ev) => {
    mouse.set((ev.clientX / innerWidth) * 2 - 1, -(ev.clientY / innerHeight) * 2 + 1);
    ray.setFromCamera(mouse, camera);
    const hit = ray.intersectObject(buildings)[0];
    if (hit && hit.instanceId !== undefined) {
      const id = bEntries[hit.instanceId][0], n = nodeById.get(id)!;
      tip.style.display = "block"; tip.style.left = `${ev.clientX + 14}px`; tip.style.top = `${ev.clientY + 14}px`;
      tip.innerHTML = tipHtml(n);
    } else tip.style.display = "none";
  });

  // HUD + legend
  const m = graph.meta;
  $("hud").innerHTML = `<h1>${m.repo.toUpperCase()}</h1><div class="sub">${layout.stats.buildings} buildings · ${layout.stats.districts} districts · ${graph.edges.filter((e) => e.kind === "import").length} import links<br>commit ${m.commit?.slice(0, 8) ?? "n/a"} · ${m.defaultView}-level view</div>
    <label><input type="checkbox" id="t-arch"> show non-code (archive) lots</label>
    <label><input type="checkbox" id="t-cx"> height = complexity (default: size)</label>`;
  $<HTMLInputElement>("t-arch").onchange = (e) => (archive.visible = (e.target as HTMLInputElement).checked);
  $<HTMLInputElement>("t-cx").onchange = (e) => { heightMode = (e.target as HTMLInputElement).checked ? "complexity" : "sloc"; placeBuildings(); };
  const svc = m.services.map((s, i) => `<div><i style="background:${SERVICE_HUES[i % SERVICE_HUES.length]}"></i>${s} <span style="opacity:.5">subsystem</span></div>`).join("");
  $("legend").innerHTML = `<b>Product subsystems</b>` + svc + `<b style="display:block;margin-top:6px">Other zones</b>` + m.zones.filter((z) => z.files > 0 && z.role !== "product").map((z) => `<div><i style="background:${colors.get(z.id)}"></i>${z.id} <span style="opacity:.5">${z.role}</span></div>`).join("")
    + `<div style="opacity:.55;margin-top:4px">height ∝ √SLOC · footprint ∝ functions<br>tests / aux zones drawn at reduced footprint</div>`;

  const resize = () => { renderer.setSize(innerWidth, innerHeight, false); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); };
  addEventListener("resize", resize); resize();
  renderer.setAnimationLoop(() => { controls.update(); renderer.render(scene, camera); });
  (window as any).__cityApi = { camera, controls, setHeightMode: (m: "sloc" | "complexity") => { heightMode = m; placeBuildings(); }, showArchive: (v: boolean) => (archive.visible = v), bounds };
  return { stats: layout.stats };
}

function tipHtml(n: GraphNode): string {
  const m = n.metrics;
  return `<b>${n.path}</b><br><span class="k">${n.lang ?? ""} · ${n.role} zone${n.quality === "approximate" ? " · approximate" : ""}</span><br>
    SLOC <b>${m.sloc ?? "?"}</b> · functions <b>${m.functions ?? 0}</b> · max complexity <b>${m.complexity ?? "?"}</b><br>
    imports <b>${m.fanOut ?? 0}</b> · imported by <b>${m.fanIn ?? 0}</b>`;
}

main().catch((e) => { $("loadmsg").textContent = `failed: ${e}`; console.error(e); });
