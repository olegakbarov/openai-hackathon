import { randomUUID } from "node:crypto";
import * as path from "node:path";
import * as os from "node:os";

/** Generate a new workspace ID. */
export function newId(): string {
  return randomUUID();
}

/** Sanitize a branch name into a filesystem-safe directory name. */
export function sanitizeBranch(branch: string): string {
  return branch.replace(/[^a-zA-Z0-9\-_.]/g, "-");
}

/**
 * Find a unique directory name by appending -2, -3, ... up to -999.
 * Returns the first name that doesn't exist.
 */
export function uniqueName(base: string, exists: (name: string) => boolean): string {
  if (!exists(base)) return base;
  for (let i = 2; i <= 999; i++) {
    const candidate = `${base}-${i}`;
    if (!exists(candidate)) return candidate;
  }
  throw new Error(`Could not find unique name for "${base}" after 999 attempts`);
}

/** Resolve the default data directory for the daemon. */
export function defaultDataDir(): string {
  const xdg = process.env.XDG_DATA_HOME;
  if (xdg) return path.join(xdg, "codex-monitor-daemon");
  return path.join(os.homedir(), ".local", "share", "codex-monitor-daemon");
}

/** Extract basename from a path, with a fallback. */
export function workspaceName(dirPath: string): string {
  return path.basename(dirPath) || "Workspace";
}

/** Normalize a relative file path to use / separators. */
export function normalizePath(p: string): string {
  return p.split(path.sep).join("/");
}

/** Parse --listen flag into host and port. */
export function parseListenAddr(addr: string): { host: string; port: number } {
  const lastColon = addr.lastIndexOf(":");
  if (lastColon === -1) {
    return { host: addr, port: 4732 };
  }
  const host = addr.slice(0, lastColon) || "127.0.0.1";
  const port = parseInt(addr.slice(lastColon + 1), 10);
  if (isNaN(port)) throw new Error(`Invalid port in listen address: ${addr}`);
  return { host, port };
}
