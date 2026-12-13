/**
 * Git reads an analyzed repo's own .git/config, which can name programs to run (core.fsmonitor, core.pager, diff.external, textconv...).
 * The analyzed repo must never get to execute anything, so every git call carries these overrides (command-line -c beats repo config).
 */
export const SAFE_GIT = ["-c", "core.fsmonitor=false", "-c", "core.hooksPath=/dev/null", "-c", "core.pager=cat", "-c", "diff.external=", "-c", "core.askPass=", "-c", "protocol.ext.allow=never"];
export const gitEnv = (): NodeJS.ProcessEnv => { const e: NodeJS.ProcessEnv = { ...process.env, GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0" }; delete e.GIT_EXTERNAL_DIFF; delete e.GIT_PAGER; delete e.GIT_SSH_COMMAND; delete e.GIT_ASKPASS; return e; };
