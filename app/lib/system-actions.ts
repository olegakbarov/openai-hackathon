import { createServerFn } from "@tanstack/react-start";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { callTool } from "./mcp-client";

const execFileAsync = promisify(execFile);
const WORKSPACE_ROOT = process.env.CODEX_WORKSPACE_PATH ?? process.cwd();
const ALLOWED_SIGNALS = new Set(["SIGTERM", "SIGKILL", "SIGINT"]);
const ALLOWED_URL_PROTOCOLS = new Set(["http:", "https:"]);

async function getProcessOwner(pid: number): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync("ps", ["-o", "user=", "-p", String(pid)]);
    const owner = stdout.trim();
    return owner ? owner : null;
  } catch {
    return null;
  }
}

function resolveWorkspacePath(rawPath: string): string {
  const base = path.resolve(WORKSPACE_ROOT);
  const resolved = path.resolve(base, rawPath);
  if (resolved !== base && !resolved.startsWith(base + path.sep)) {
    throw new Error("path is outside workspace");
  }
  return resolved;
}

async function openInFileManager(targetPath: string): Promise<void> {
  if (process.platform === "darwin") {
    await execFileAsync("open", [targetPath]);
    return;
  }
  if (process.platform === "win32") {
    await execFileAsync("cmd", ["/c", "start", "", targetPath]);
    return;
  }
  await execFileAsync("xdg-open", [targetPath]);
}

async function openInFileManagerSelect(targetPath: string): Promise<void> {
  if (process.platform === "darwin") {
    await execFileAsync("open", ["-R", targetPath]);
    return;
  }
  if (process.platform === "win32") {
    await execFileAsync("explorer", ["/select,", targetPath]);
    return;
  }
  // Linux doesn't have a universal "select" flag; just open parent folder.
  await execFileAsync("xdg-open", [path.dirname(targetPath)]);
}

export const killProcess = createServerFn({ method: "POST" })
  .validator((input: { pid: number; signal?: string }) => input)
  .handler(async ({ data }) => {
    const pid = Number(data.pid);
    if (!Number.isInteger(pid) || pid < 2) {
      throw new Error("invalid pid");
    }
    if (pid === process.pid || pid === process.ppid) {
      throw new Error("refusing to kill server process");
    }

    const signal =
      typeof data.signal === "string" && ALLOWED_SIGNALS.has(data.signal)
        ? data.signal
        : "SIGTERM";

    if (process.platform !== "win32") {
      const owner = await getProcessOwner(pid);
      if (!owner) {
        throw new Error("process not found");
      }
      const currentUser = os.userInfo().username;
      if (owner !== currentUser) {
        throw new Error("permission denied");
      }
    }

    try {
      process.kill(pid, signal as NodeJS.Signals);
    } catch (err) {
      throw new Error(err instanceof Error ? err.message : String(err));
    }

    return { ok: true, pid, signal };
  });

export const openFolder = createServerFn({ method: "POST" })
  .validator((input: { path: string }) => input)
  .handler(async ({ data }) => {
    if (!data.path || typeof data.path !== "string") {
      throw new Error("path is required");
    }

    const resolved = resolveWorkspacePath(data.path);
    const stat = await fs.stat(resolved).catch(() => null);
    if (!stat?.isDirectory()) {
      throw new Error("path is not a folder");
    }

    await openInFileManager(resolved);
    return { ok: true, path: resolved };
  });

export const openFile = createServerFn({ method: "POST" })
  .validator((input: { path: string }) => input)
  .handler(async ({ data }) => {
    if (!data.path || typeof data.path !== "string") {
      throw new Error("path is required");
    }

    const resolved = resolveWorkspacePath(data.path);
    const stat = await fs.stat(resolved).catch(() => null);
    if (!stat?.isFile()) {
      throw new Error("path is not a file");
    }

    await openInFileManager(resolved);
    return { ok: true, path: resolved };
  });

export const revealPath = createServerFn({ method: "POST" })
  .validator((input: { path: string }) => input)
  .handler(async ({ data }) => {
    if (!data.path || typeof data.path !== "string") {
      throw new Error("path is required");
    }

    const resolved = resolveWorkspacePath(data.path);
    const stat = await fs.stat(resolved).catch(() => null);
    if (!stat) {
      throw new Error("path not found");
    }

    await openInFileManagerSelect(resolved);
    return { ok: true, path: resolved };
  });

export const openUrl = createServerFn({ method: "POST" })
  .validator((input: { url: string }) => input)
  .handler(async ({ data }) => {
    if (!data.url || typeof data.url !== "string") {
      throw new Error("url is required");
    }

    let parsed: URL;
    try {
      parsed = new URL(data.url);
    } catch {
      throw new Error("invalid url");
    }
    if (!ALLOWED_URL_PROTOCOLS.has(parsed.protocol)) {
      throw new Error("unsupported url protocol");
    }

    await openInFileManager(parsed.toString());
    return { ok: true, url: parsed.toString() };
  });

export const setAlertRule = createServerFn({ method: "POST" })
  .validator(
    (input: {
      metric: string;
      comparator: string;
      threshold: number;
      label?: string;
    }) => input
  )
  .handler(async ({ data }) => {
    if (!data.metric || typeof data.metric !== "string") {
      throw new Error("metric is required");
    }
    if (!data.comparator || typeof data.comparator !== "string") {
      throw new Error("comparator is required");
    }
    if (typeof data.threshold !== "number" || !Number.isFinite(data.threshold)) {
      throw new Error("threshold is required");
    }

    const result = await callTool("system.alerts.set", {
      metric: data.metric,
      comparator: data.comparator,
      threshold: data.threshold,
      label: data.label ?? data.metric,
      format: "raw",
    });

    if (!result) {
      throw new Error("alert rule update failed");
    }

    return { ok: true, result };
  });
