import fs from "node:fs";
import path from "node:path";

/** Infrastructure-as-files: Dockerfiles, compose, GitHub workflows, Kubernetes manifests, Makefiles, Terraform. Line-pattern parsing only. */
export type InfraKind = "dockerfile" | "compose" | "ci" | "k8s" | "make" | "terraform";
export interface InfraItem { kind: InfraKind; file: string; line: number; name: string; detail: string[] }

const isDocker = (f: string) => /(^|\/)Dockerfile[\w.-]*$|\.dockerfile$/i.test(f);
const isCompose = (f: string) => /(^|\/)(docker-)?compose[\w.-]*\.ya?ml$/i.test(f);
const isWorkflow = (f: string) => /(^|\/)\.github\/workflows\/[^/]+\.ya?ml$/.test(f) || /(^|\/)\.gitlab-ci\.ya?ml$/.test(f) || /(^|\/)\.circleci\/config\.yml$/.test(f);
const isMake = (f: string) => /(^|\/)(Makefile|makefile|GNUmakefile)$/.test(f);
const isTf = (f: string) => /\.tf$/.test(f);
const isYaml = (f: string) => /\.ya?ml$/.test(f);
export const isInfraCandidate = (f: string) => isDocker(f) || isCompose(f) || isWorkflow(f) || isMake(f) || isTf(f) || (isYaml(f) && /(k8s|kube|manifests?|deploy|helm|charts?)\b/i.test(f));

const indentOf = (l: string) => l.length - l.trimStart().length;

export function scanInfra(root: string, files: string[]): InfraItem[] {
  const out: InfraItem[] = [];
  for (const f of files) {
    if (!isInfraCandidate(f)) continue;
    let text: string;
    try { const abs = path.join(root, f); if (fs.statSync(abs).size > 500_000) continue; text = fs.readFileSync(abs, "utf8"); } catch { continue; }
    const lines = text.split(/\r?\n/);
    if (isDocker(f)) {
      lines.forEach((l, i) => {
        let m: RegExpExecArray | null;
        if ((m = /^\s*FROM\s+(?:--platform=\S+\s+)?(\S+)(?:\s+AS\s+(\S+))?/i.exec(l))) out.push({ kind: "dockerfile", file: f, line: i + 1, name: m[1], detail: [m[2] ? `stage ${m[2]}` : "base image"] });
        else if ((m = /^\s*EXPOSE\s+(.+)/i.exec(l))) out.push({ kind: "dockerfile", file: f, line: i + 1, name: `EXPOSE ${m[1].trim()}`, detail: ["port"] });
        else if ((m = /^\s*(ENTRYPOINT|CMD)\s+(.+)/i.exec(l))) out.push({ kind: "dockerfile", file: f, line: i + 1, name: m[1].toUpperCase(), detail: [m[2].trim().slice(0, 80)] });
      });
    } else if (isCompose(f)) {
      let inSvc = false, svcIndent = -1, cur: InfraItem | null = null, sub = "";
      lines.forEach((l, i) => {
        if (!l.trim() || l.trim().startsWith("#")) return;
        const ind = indentOf(l), t = l.trim();
        if (ind === 0) { inSvc = /^services:\s*$/.test(t); cur = null; return; }
        if (!inSvc) return;
        if (svcIndent < 0) svcIndent = ind;
        if (ind === svcIndent && /^[\w.-]+:\s*$/.test(t)) { cur = { kind: "compose", file: f, line: i + 1, name: t.slice(0, -1), detail: [] }; out.push(cur); sub = ""; return; }
        if (!cur) return;
        let m: RegExpExecArray | null;
        if ((m = /^(image|build|command):\s*(.*)$/.exec(t)) && ind === svcIndent + 2) cur.detail.push(`${m[1]} ${m[2].slice(0, 60)}`.trim());
        else if (/^(ports|depends_on|volumes|networks):\s*$/.test(t) && ind === svcIndent + 2) sub = t.slice(0, -1);
        else if (/^(ports|depends_on):\s*\[/.test(t)) cur.detail.push(t.slice(0, 70));
        else if (ind > svcIndent + 2 && sub && (m = /^-\s*["']?([^"']+)["']?/.exec(t)) && (sub === "ports" || sub === "depends_on")) cur.detail.push(`${sub === "ports" ? "port" : "depends on"} ${m[1].replace(/:\s*$/, "")}`);
        else if (ind > svcIndent + 2 && sub === "depends_on" && (m = /^([\w.-]+):\s*$/.exec(t))) cur.detail.push(`depends on ${m[1]}`);
      });
    } else if (isWorkflow(f)) {
      let inOn = false, inJobs = false;
      lines.forEach((l, i) => {
        if (!l.trim() || l.trim().startsWith("#")) return;
        const ind = indentOf(l), t = l.trim();
        let m: RegExpExecArray | null;
        if (ind === 0) { inOn = /^(on|"on"):/.test(t); inJobs = /^jobs:\s*$/.test(t); if (inOn && (m = /^(?:on|"on"):\s*\[?([\w, -]+)\]?\s*$/.exec(t)) && m[1].trim()) m[1].split(/[, ]+/).filter(Boolean).forEach((ev) => out.push({ kind: "ci", file: f, line: i + 1, name: `trigger ${ev}`, detail: [] })); return; }
        if (inOn && ind <= 4 && (m = /^([\w_-]+):/.exec(t))) { out.push({ kind: "ci", file: f, line: i + 1, name: `trigger ${m[1]}`, detail: [] }); return; }
        if (inOn && (m = /^-?\s*cron:\s*["']?([^"']+)["']?/.exec(t))) { out.push({ kind: "ci", file: f, line: i + 1, name: `schedule ${m[1].trim()}`, detail: ["cron"] }); return; }
        if (inJobs && ind === 2 && (m = /^([\w_-]+):\s*$/.exec(t))) out.push({ kind: "ci", file: f, line: i + 1, name: `job ${m[1]}`, detail: [] });
        else if (inJobs && (m = /^runs-on:\s*(.+)/.exec(t)) && out.length) out[out.length - 1].detail.push(`runs on ${m[1].trim()}`);
      });
      if (!out.some((o) => o.file === f)) out.push({ kind: "ci", file: f, line: 1, name: path.basename(f), detail: ["CI config"] });
    } else if (isMake(f)) {
      lines.forEach((l, i) => { const m = /^([A-Za-z0-9_][\w.-]*):(?!=)(?:\s|$)/.exec(l); if (m && !m[1].startsWith(".")) out.push({ kind: "make", file: f, line: i + 1, name: m[1], detail: ["make target"] }); });
    } else if (isTf(f)) {
      lines.forEach((l, i) => { const m = /^\s*(resource|data|module|provider)\s+"([^"]+)"(?:\s+"([^"]+)")?/.exec(l); if (m) out.push({ kind: "terraform", file: f, line: i + 1, name: `${m[1]} ${m[2]}${m[3] ? "." + m[3] : ""}`, detail: [] }); });
    } else if (isYaml(f)) {
      // Kubernetes: documents that carry apiVersion + kind (+ metadata.name)
      let api = false, kind = "", kindLine = 0, name = "";
      const flush = () => { if (api && kind) out.push({ kind: "k8s", file: f, line: kindLine, name: `${kind}${name ? " " + name : ""}`, detail: [] }); api = false; kind = ""; name = ""; };
      lines.forEach((l, i) => {
        if (/^---/.test(l)) { flush(); return; }
        let m: RegExpExecArray | null;
        if (/^apiVersion:/.test(l)) api = true;
        else if ((m = /^kind:\s*(\w+)/.exec(l))) { kind = m[1]; kindLine = i + 1; }
        else if (!name && (m = /^ {2}name:\s*([\w.-]+)/.exec(l))) name = m[1];
      });
      flush();
    }
  }
  return out;
}
