import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { fileURLToPath } from "node:url";
import { spawn, type ChildProcess } from "node:child_process";
import Fastify from "fastify";
import { wouldClone } from "./resolve.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PROJECT = path.resolve(HERE, "..");

export interface SavedCity { name: string; root: string; files: number; savedAt: number; running?: string }
interface Job { id: string; input: string; state: "starting" | "ready" | "error"; url?: string; msg: string; log: string[]; child?: ChildProcess; port: number }

/** Saved cities = .cache/<name>/graph.json written by earlier runs. Test fixtures (cc-fixture-*) are not listed. */
export function listSaved(cacheDir: string): SavedCity[] {
  const out: SavedCity[] = [];
  let names: string[] = [];
  try { names = fs.readdirSync(cacheDir); } catch { return out; }
  for (const n of names) {
    if (n.startsWith("cc-fixture-") || n.startsWith(".")) continue;
    const g = path.join(cacheDir, n, "graph.json");
    try {
      const st = fs.statSync(g);
      const metaFile = path.join(cacheDir, n, "meta.json");
      let m: { root?: string; files?: number } = {};
      try { m = JSON.parse(fs.readFileSync(metaFile, "utf8")); } catch {
        if (st.size > 150e6) continue;
        const gj = JSON.parse(fs.readFileSync(g, "utf8"));
        m = { root: gj.meta?.root, files: (gj.nodes ?? []).filter((n: { kind: string }) => n.kind === "file").length };
      }
      if (!m.root || !fs.existsSync(m.root)) continue; // the source folder is gone: nothing to open
      out.push({ name: n, root: m.root, files: Number(m.files) || 0, savedAt: st.mtimeMs });
    } catch { /* not a city */ }
  }
  return out.sort((a, b) => b.savedAt - a.savedAt);
}

const freePort = (from: number) => new Promise<number>((res, rej) => {
  const tryPort = (p: number) => { if (p > from + 200) return rej(new Error("no free port")); const s = net.createServer(); s.once("error", () => tryPort(p + 1)); s.listen(p, "127.0.0.1", () => s.close(() => res(p))); };
  tryPort(from);
});

/** Home page server: lists saved cities and starts one city server per repo (child processes it owns). */
export async function startHome(port = 4173, opts: { cacheDir?: string; childPortBase?: number } = {}) {
  const cacheDir = opts.cacheDir ?? path.join(PROJECT, ".cache");
  const app = Fastify({ logger: false });
  const loopbackHost = (h?: string) => !!h && /^(127\.0\.0\.1|localhost|\[::1\])(:\d+)?$/i.test(h);
  const sameOrigin = (o?: string, host?: string) => !o || (() => { try { return new URL(o).host === host; } catch { return false; } })();
  app.addHook("onRequest", async (req, reply) => {
    if (!loopbackHost(req.headers.host) || (req.method !== "GET" && !sameOrigin(req.headers.origin, req.headers.host))) return reply.code(403).send({ error: "forbidden" });
  });
  const jobs = new Map<string, Job>();
  let seq = 0;
  const homeUrl = `http://127.0.0.1:${port}`;

  app.get("/", async (_q, r) => r.type("text/html").send(HOME_HTML));
  app.get("/api/cities", async () => {
    const saved = listSaved(cacheDir);
    for (const c of saved) for (const j of jobs.values()) if (j.state === "ready" && j.input === c.root) c.running = j.url;
    return { cities: saved, running: [...jobs.values()].filter((j) => j.state === "ready").map((j) => ({ input: j.input, url: j.url })) };
  });
  app.post("/api/open", async (req, r) => {
    const body = (req.body ?? {}) as { input?: unknown; confirmClone?: unknown };
    const input = String(body.input ?? "").trim();
    if (!input || input.length > 500 || input.startsWith("-") || /[\0\r\n]/.test(input)) return r.code(400).send({ error: "enter a folder path, a folder name, owner/name or a GitHub URL" });
    for (const j of jobs.values()) if (j.input === input && j.state !== "error") return { id: j.id };
    // cloning uses the network and writes into target/: never without an explicit confirmation from the page
    const cl = wouldClone(input, { cloneDir: path.join(PROJECT, "target"), cwd: PROJECT });
    if (cl && body.confirmClone !== true) return { needsClone: cl.url };
    const p = await freePort((opts.childPortBase ?? 4400) + jobs.size);
    const id = String(++seq);
    const job: Job = { id, input, state: "starting", msg: "analyzing…", log: [], port: p };
    jobs.set(id, job);
    // the input is a single argv element (no shell); the child is the normal CLI, so all read-only/sandbox rules apply unchanged
    const child = spawn(process.execPath, [path.join(PROJECT, "bin/code-city.mjs"), input, "--no-open", `--port=${p}`, `--home=${homeUrl}`], { cwd: PROJECT, stdio: ["ignore", "pipe", "pipe"], env: process.env });
    job.child = child;
    const onData = (b: Buffer) => {
      for (const line of b.toString().split("\n")) {
        if (!line.trim()) continue;
        job.log.push(line); if (job.log.length > 30) job.log.shift();
        const m = /city is live at (\S+)/.exec(line);
        if (m) { job.state = "ready"; job.url = m[1]; job.msg = "ready"; }
        else if (job.state === "starting") job.msg = line.replace(/^\[code-city\]\s*/, "").slice(0, 160);
      }
    };
    child.stdout?.on("data", onData); child.stderr?.on("data", onData);
    child.on("exit", (code) => { if (job.state !== "ready") { job.state = "error"; job.msg = job.log.filter((l) => !/^\s*$/.test(l)).slice(-1)[0]?.replace(/^\[code-city\]\s*/, "") || `exited with code ${code}`; } else { job.state = "error"; job.msg = "city server stopped"; } });
    return { id };
  });
  app.get("/api/job/:id", async (req, r) => {
    const j = jobs.get((req.params as { id: string }).id);
    if (!j) return r.code(404).send({ error: "unknown job" });
    return { id: j.id, state: j.state, url: j.url, msg: j.msg };
  });

  await app.listen({ port, host: "127.0.0.1" });
  const close = async () => { for (const j of jobs.values()) j.child?.kill(); await app.close(); };
  return { app, url: homeUrl, close, jobs };
}

const HOME_HTML = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Code City</title>
<style>
:root{color-scheme:dark}
*{box-sizing:border-box}
body{margin:0;min-height:100vh;background:radial-gradient(1200px 600px at 50% 110%,#17254d 0,#0a0e1a 60%);color:#d6e0f5;font:14px/1.5 system-ui,-apple-system,Segoe UI,sans-serif}
main{max-width:860px;margin:0 auto;padding:56px 22px 80px}
h1{font-size:34px;letter-spacing:.14em;margin:0 0 4px;color:#fff}
h1 span{color:#67e8f9}
p.sub{margin:0 0 30px;color:#8fa3cc}
section{background:rgba(16,26,51,.78);border:1px solid #243a6a;border-radius:14px;padding:18px 20px;margin:0 0 22px}
h2{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:#8fd0ff;margin:0 0 12px}
form{display:flex;gap:10px;flex-wrap:wrap}
input{flex:1 1 300px;background:#0a1226;color:#fff;border:1px solid #2c4580;border-radius:9px;padding:10px 12px;font:inherit}
input:focus{outline:2px solid #4a78d0;outline-offset:1px}
button{background:#1b2f5e;color:#fff;border:1px solid #4a78d0;border-radius:9px;padding:9px 16px;font:inherit;cursor:pointer}
button:hover{background:#25408a}button:disabled{opacity:.5;cursor:default}
.hint{font-size:12px;color:#7d92bd;margin:10px 0 0}
.card{display:flex;align-items:center;gap:12px;padding:10px 12px;border:1px solid #1f3260;border-radius:10px;margin:0 0 8px;background:rgba(10,18,38,.7)}
.card b{color:#fff}.card small{color:#7d92bd;display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:46ch}
.card .grow{flex:1;min-width:0}
.tag{font-size:11px;color:#6ee7b7;border:1px solid #1f6b52;border-radius:8px;padding:0 7px}
#status{min-height:22px;margin-top:10px;color:#9fb4de}
#status.err{color:#ff8a7a}
.empty{color:#7d92bd}
</style></head><body><main>
<h1>CODE <span>CITY</span></h1>
<p class="sub">A live night-city view of a software repository. Pick a saved city or build one from another repo.</p>
<section><h2>Build a city from another repo</h2>
<form id="f"><input id="in" placeholder="folder path, folder name, owner/name or GitHub URL" autocomplete="off" spellcheck="false" aria-label="repository"><button id="go">Build city</button></form>
<p class="hint">A local folder is only read, never run or changed. <b>owner/name</b> or a GitHub URL is cloned (hooks disabled, then made read-only) into <code>target/</code>: that is the only thing here that uses the network.</p>
<div id="status" role="status" aria-live="polite"></div></section>
<section><h2>Saved cities</h2><div id="list"><span class="empty">loading…</span></div></section>
</main><script>
const $=(i)=>document.getElementById(i);
const esc=(s)=>String(s).replace(/[&<>"]/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const post=(u,b)=>fetch(u,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(b)}).then((r)=>r.json());
function status(t,err){const s=$("status");s.textContent=t;s.className=err?"err":"";}
function ask(url,input){
  const s=$("status");s.className="";s.innerHTML="This will <b>clone</b> "+esc(url)+" from GitHub into <code>target/</code> (network use, then read-only). <button id=\"yes\">Clone and build</button> <button id=\"no\">Cancel</button>";
  $("yes").onclick=()=>open(input,true);$("no").onclick=()=>{status("cancelled: nothing was cloned");$("go").disabled=false;};
}
async function open(input,ok){
  $("go").disabled=true;status("starting…");
  const r=await post("/api/open",{input,confirmClone:ok===true});
  if(r.error){status(r.error,true);$("go").disabled=false;return;}
  if(r.needsClone){ask(r.needsClone,input);return;}
  for(;;){
    const j=await fetch("/api/job/"+r.id).then((x)=>x.json());
    if(j.state==="ready"){$("status").innerHTML='City ready: <a href="'+esc(j.url)+'" style="color:#67e8f9">open '+esc(j.url)+'</a>';$("go").disabled=false;location.href=j.url;return;}
    if(j.state==="error"){status(j.msg||"failed",true);$("go").disabled=false;return;}
    status(j.msg||"analyzing…");await new Promise((z)=>setTimeout(z,700));
  }
}
$("f").onsubmit=(e)=>{e.preventDefault();const v=$("in").value.trim();if(v)open(v);};
async function list(){
  const d=await fetch("/api/cities").then((r)=>r.json());
  $("list").innerHTML=d.cities.length?d.cities.map((c,i)=>'<div class="card"><div class="grow"><b>'+esc(c.name)+'</b> '+(c.running?'<span class="tag">running</span>':'')+'<small title="'+esc(c.root)+'">'+esc(c.root)+'</small></div><small>'+(c.files?c.files+' files · ':'')+new Date(c.savedAt).toLocaleDateString()+'</small><button data-i="'+i+'">Open</button></div>').join(""):'<span class="empty">No saved cities yet. Build one above.</span>';
  $("list").querySelectorAll("button").forEach((b)=>b.onclick=()=>open(d.cities[b.dataset.i].root));
}
list();
</script></body></html>`;
