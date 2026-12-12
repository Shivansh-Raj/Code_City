// node scripts/genrepo.mjs <outDir> [files=5000] [locPerFile=100] : deterministic synthetic Python repo for perf tests.
import fs from "node:fs"; import path from "node:path";
const [out, nf = "5000", loc = "100"] = process.argv.slice(2);
const N = Number(nf), L = Number(loc);
let seed = 42; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const pkgs = 25, subs = 8;
const mods = [];
for (let i = 0; i < N; i++) { const p = Math.floor(rnd() * pkgs), s = Math.floor(rnd() * subs); mods.push(`svc${p}/sub${s}/mod${i}`); }
fs.rmSync(out, { recursive: true, force: true });
mods.forEach((m, i) => {
  const lines = [];
  for (let k = 0; k < 1 + Math.floor(rnd() * 4); k++) { const t = mods[Math.floor(rnd() * N)]; if (t !== m) lines.push(`from ${t.replace(/\//g, ".")} import f0`); }
  if (rnd() < 0.3) lines.push("import requests");
  const size = Math.max(10, Math.floor(L * (0.2 + rnd() * rnd() * 4)));
  for (let f = 0; lines.length < size; f++) {
    lines.push(`def f${f}(a, b):`);
    const br = Math.floor(rnd() * 6);
    for (let b = 0; b < br; b++) lines.push(`    if a > ${b}:`, `        b += ${b}`);
    lines.push("    return a + b", "");
  }
  const file = path.join(out, m + ".py"); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, lines.join("\n") + "\n");
});
console.log("generated", N, "files");
