/**
 * Graph schema (schemaVersion 1). Documented in docs/SCHEMA.md.
 * The analyzer produces a `Graph`; server and renderer only consume it.
 */

export type NodeKind = "repo" | "dir" | "file" | "function" | "external";
export type ZoneRole = "product" | "tests" | "aux";
export type Quality = "exact" | "approximate" | "none";

export interface Metrics {
  loc?: number; // physical lines
  sloc?: number; // non-blank, non-comment lines
  bytes?: number;
  files?: number; // rollup (dirs) or 1
  functions?: number;
  topOwnerShare?: number; // top author's share of commits (0..1)
  hotspot?: number; // churn x complexity, normalized 0..1
  cycle?: number; // 1-based id of the import cycle this file belongs to
  orphan?: number; // 1 = no static importer found
  docRefs?: number; // doc files that mention this file by path
  testedBy?: number; // product files: number of test-zone files that import it (static, not coverage)
  changed?: number; // 1 = modified, 2 = new/untracked, relative to HEAD (uncommitted)
  exported?: number; // function: 1 = exported / public by language convention
  decorated?: number; // python function: 1 = has a decorator (framework-registered, so never reported as an unreferenced name)
  method?: number; // function: 1 = class member (public API of a library is invisible to a name search)
  dead?: number; // function: 1 = name never referenced elsewhere (static, inferred)
  deadFns?: number; // file: count of such functions
  god?: number; // 1 = file is very large / does too much
  dupLines?: number; // lines in duplicated blocks
  secrets?: number; // secret-looking lines (values are never stored)
  classes?: number;
  complexity?: number; // file: max function complexity; function: its own; dir: max below
  complexityMean?: number;
  complexitySum?: number;
  markers?: number; // TODO/FIXME/HACK/XXX
  fanIn?: number; // distinct internal files importing this file
  fanOut?: number; // distinct internal files this file imports
  extFanOut?: number; // distinct external packages imported
  // filled by git.ts (M4)
  churn30d?: number;
  churnTotal?: number;
  authors?: number;
  lastCommit?: string;
  // filled by risk.ts (M4)
  [k: string]: number | string | undefined;
}

export interface Issue {
  id: string;
  nodeId: string;
  line?: number;
  severity: 1 | 2 | 3 | 4 | 5;
  source: "todo" | "linter" | "typecheck" | "test" | "complexity" | "parse-error" | "broken-import" | "secret";
  message: string;
}

export interface RiskFactor {
  name: string;
  raw: number | string | null;
  normalized: number; // 0..1
  weight: number;
  contribution: number; // points of the 0..100 score
}

export interface Risk {
  score: number;
  level: "healthy" | "watch" | "high" | "critical";
  factors: RiskFactor[];
  droppedFactors: string[]; // factors with no data
}

export interface GraphNode {
  id: string; // stable, path-based
  kind: NodeKind;
  name: string;
  path: string;
  parent: string | null;
  zone: string | null; // top-level zone id (null for repo)
  role: ZoneRole | null;
  lang: string | null;
  archive?: boolean; // non-code file: shown as flat lot
  service?: string | null; // owning service id (a dir node id) for file/dir nodes
  isService?: boolean;
  quality: Quality; // how the metrics were obtained
  line?: number; // functions
  endLine?: number;
  extCategory?: "stdlib" | "thirdparty" | "system";
  metrics: Metrics;
  risk?: Risk;
  issues?: string[]; // issue ids
  owners?: { name: string; commits: number }[]; // top authors by commits touching this file
}

export interface Evidence {
  file: string;
  line: number;
  text?: string;
}

export interface GraphEdge {
  from: string;
  to: string;
  kind: "import" | "http" | "grpc" | "queue" | "config" | "external" | "process";
  weight: number;
  confidence: "detected" | "inferred";
  evidence: Evidence[];
}

export interface Graph {
  schemaVersion: 1;
  meta: {
    repo: string;
    root: string;
    commit: string | null;
    generatedAt: string;
    analyzerVersion: string;
    configHash: string;
    defaultView: "file" | "service";
    serviceCount: number;
    services: string[];
    zones: { id: string; role: ZoneRole; sloc: number; files: number }[];
    languages: Record<string, number>; // sloc per language
    unparsable: { path: string; reason: string }[];
    seq?: number; // live-update sequence number (server-assigned)
    git?: { commits: number; refTime: number }; // refTime = newest commit (unix seconds); time windows are anchored here
    toolReports: Record<string, "used" | "none">;
    risk?: { weightsUsed: Record<string, number>; droppedFactors: string[]; bands: { watch: number; high: number; critical: number } };
    trace?: import("./analyzer/calls.js").TraceData; // static call graph + request-trace entry points (Python; inferred where marked)
    api?: import("./analyzer/api.js").Endpoint[]; // API surface (inbound routes/jobs/CLI, outbound calls) with file:line evidence
    people?: import("./analyzer/people.js").PeopleReport; // authors, key-person files, hotspots
    quality?: import("./analyzer/structure.js").QualityReport; // import cycles, unreferenced files, hubs, duplicated blocks
    data?: import("./analyzer/sql.js").DataReport; // tables defined/referenced + migrations (static patterns; inferred)
    worktree?: { modified: number; added: number; deleted: number }; // uncommitted changes vs HEAD
    docs?: import("./analyzer/docs.js").DocsReport; // docs -> code links and broken path references
    env?: import("./analyzer/env.js").EnvVar[]; // environment variables read/declared (names + file:line only)
    infra?: import("./analyzer/infra.js").InfraItem[]; // Dockerfiles, compose services, CI jobs, k8s kinds, make targets, terraform resources
    deps?: import("./analyzer/deps.js").DepsReport; // declared dependencies (manifests/locks) cross-checked against imports
    notes: string[];
  };
  nodes: GraphNode[];
  edges: GraphEdge[];
  issues: Issue[];
}
