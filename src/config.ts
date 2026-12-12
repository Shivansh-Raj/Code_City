import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import type { ZoneRole } from "./types.js";

/** User-tunable settings. Everything has a default; `code-city.config.json` in the analyzed repo or CWD overrides. */
export interface Config {
  /** glob patterns (relative, `/` separated) excluded from analysis */
  ignore: string[];
  /** show these zones as aux even if big (names of top-level dirs) */
  auxNames: string[];
  /** explicit zone roles by top-level dir name; overrides auto detection */
  zoneRoles: Record<string, ZoneRole>;
  /** explicit service roots (dir paths whose direct child dirs are services); empty = auto */
  serviceRoots: string[];
  /** below this many services, default to the file-level city */
  minServicesForServiceView: number;
  /** skip files bigger than this */
  maxFileBytes: number;
  /** risk settings; used from M4 */
  risk: {
    weights: Record<string, number>;
    thresholds: {
      complexityBad: number; // max cyclomatic complexity considered bad
      complexityOk: number;
      slocBad: number;
      slocOk: number;
      churnFloor: number;
      couplingFloor: number;
      trivialSloc: number;
      functionComplexityIssue: number;
    };
    bands: { watch: number; high: number; critical: number };
    churnWindowDays: number;
  };
  height: {
    mode: "sloc" | "complexity";
    k: number;
    min: number;
    max: number;
  };
  /** relative footprint scale per zone role: product is the hero, tests/aux are drawn smaller (heights are NOT scaled) */
  layout: { roleScale: Record<string, number> };
  /** sandboxed pytest/coverage; see docs. Off unless explicitly enabled. */
  testRun: { enabled: boolean; timeoutSec: number };
}

export const DEFAULT_CONFIG: Config = {
  ignore: [
    "**/node_modules/**", "**/.git/**", "**/__pycache__/**", "**/*.pyc",
    "**/.venv/**", "**/.venv-*/**", "**/venv/**", "**/dist/**", "**/build/**",
    "**/vendor/**", "**/.mypy_cache/**", "**/.pytest_cache/**", "**/.DS_Store",
    "**/*.min.js", "**/*.map", "**/package-lock.json", "**/yarn.lock", "**/pnpm-lock.yaml",
    "**/*.lock", "**/*.lock.txt",
  ],
  auxNames: ["scripts", "spikes", "tools", "examples", "docs", "audit", "bench", "benchmarks",
    "fixtures", "vendor", "samples", "requirements", "tmp", "misc"],
  zoneRoles: {},
  serviceRoots: [],
  minServicesForServiceView: 20,
  maxFileBytes: 2_000_000,
  risk: {
    weights: {
      complexity: 0.22, size: 0.12, churn: 0.18, coupling: 0.16, authors: 0.05,
      debt: 0.05, testGap: 0.12, failingTests: 0.2, lint: 0.1,
    },
    thresholds: {
      complexityOk: 5, complexityBad: 15, // max function cyclomatic complexity in a file: <=ok scores 0, >=bad scores 1 (absolute)
      slocOk: 150, slocBad: 800, // file sloc, absolute
      churnFloor: 5, // commits in window below which the relative churn percentile is damped (raw/floor)
      couplingFloor: 10, // fanIn+fanOut below which the coupling percentile is damped
      trivialSloc: 50, // files smaller than this barely count as test-gap risk
      functionComplexityIssue: 10, // functions above this get a complexity issue
    },
    bands: { watch: 35, high: 60, critical: 80 },
    churnWindowDays: 30,
  },
  height: { mode: "sloc", k: 1.1, min: 1.5, max: 34 },
  layout: { roleScale: { product: 1, tests: 0.5, aux: 0.35 } },
  testRun: { enabled: false, timeoutSec: 300 },
};

function merge<T>(base: T, over: any): T {
  if (over === null || typeof over !== "object" || Array.isArray(over)) return (over ?? base) as T;
  const out: any = Array.isArray(base) ? [...(base as any)] : { ...(base as any) };
  for (const [k, v] of Object.entries(over)) {
    out[k] = k in out && out[k] && typeof out[k] === "object" && !Array.isArray(out[k]) ? merge(out[k], v) : v;
  }
  return out;
}

/** Load config: defaults < ./code-city.config.json (cwd) < <repo>/code-city.config.json. Invalid files are reported, not fatal. */
export function loadConfig(repoRoot: string, warn: (m: string) => void = console.warn): Config {
  let cfg = DEFAULT_CONFIG;
  for (const p of [path.resolve("code-city.config.json"), path.join(repoRoot, "code-city.config.json")]) {
    if (!fs.existsSync(p)) continue;
    try {
      cfg = merge(cfg, JSON.parse(fs.readFileSync(p, "utf8")));
    } catch (e) {
      warn(`config ${p} ignored: ${(e as Error).message}`);
    }
  }
  return cfg;
}

export function configHash(cfg: Config): string {
  return crypto.createHash("sha1").update(JSON.stringify(cfg)).digest("hex").slice(0, 10);
}
