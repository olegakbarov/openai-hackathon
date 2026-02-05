import * as fs from "node:fs/promises";
import * as path from "node:path";
import { Dirent } from "node:fs";
import type { Router } from "../router.js";
import type { HandlerContext } from "../types.js";
import { normalizePath } from "../util.js";
import { logDebug, logWarn } from "../logger.js";

/** Directories to skip during file walks. */
const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "target",
  "release-artifacts",
]);

/** Maximum number of file entries to return. */
const MAX_FILES = 20_000;

/** Maximum bytes to read from a single file. */
const MAX_READ_BYTES = 400_000;

/**
 * Register file operation handlers.
 */
export function registerFileHandlers(router: Router): void {
  // ── list_workspace_files ──

  router.register(
    "list_workspace_files",
    async (params: unknown, ctx: HandlerContext) => {
      const { workspaceId } = params as { workspaceId: string };
      logDebug("files", "list_workspace_files", { workspaceId });

      const workspace = ctx.workspaceManager.get(workspaceId);
      if (!workspace) {
        throw new Error("workspace not found");
      }

      const root = workspace.path;
      const results: string[] = [];

      await walkDir(root, root, results);

      // Sort lexicographically and cap at MAX_FILES
      results.sort();
      if (results.length > MAX_FILES) {
        results.length = MAX_FILES;
      }

      return results;
    },
  );

  // ── read_workspace_file ──

  router.register(
    "read_workspace_file",
    async (params: unknown, ctx: HandlerContext) => {
      const { workspaceId, path: filePath } = params as {
        workspaceId: string;
        path: string;
      };
      logDebug("files", "read_workspace_file", {
        workspaceId,
        path: filePath,
      });

      const workspace = ctx.workspaceManager.get(workspaceId);
      if (!workspace) {
        throw new Error("workspace not found");
      }

      const root = await fs.realpath(workspace.path);
      const candidate = await fs.realpath(
        path.resolve(workspace.path, filePath),
      );

      // Path traversal guard: resolved path must be under workspace root
      if (!candidate.startsWith(root + path.sep) && candidate !== root) {
        logWarn("files", "path traversal blocked", {
          workspaceId,
          path: filePath,
        });
        throw new Error("Path traversal detected");
      }

      // Must be a regular file
      const stat = await fs.stat(candidate);
      if (!stat.isFile()) {
        throw new Error("Not a regular file");
      }

      // Read up to MAX_READ_BYTES
      const fd = await fs.open(candidate, "r");
      try {
        const buffer = Buffer.alloc(Math.min(stat.size, MAX_READ_BYTES));
        const { bytesRead } = await fd.read(buffer, 0, buffer.length, 0);
        const truncated = stat.size > MAX_READ_BYTES;

        // Validate UTF-8
        const content = buffer.subarray(0, bytesRead).toString("utf-8");
        if (hasReplacementCharacter(buffer.subarray(0, bytesRead), content)) {
          throw new Error("File is not valid UTF-8");
        }

        return { content, truncated };
      } finally {
        await fd.close();
      }
    },
  );
}

/**
 * Recursively walk a directory, collecting relative paths.
 * Skips directories in the SKIP_DIRS set. Includes hidden files.
 */
async function walkDir(
  root: string,
  dir: string,
  results: string[],
): Promise<void> {
  if (results.length >= MAX_FILES) return;

  let entries: Dirent[];
  try {
    entries = await fs.readdir(dir, { withFileTypes: true }) as Dirent[];
  } catch {
    return;
  }

  for (const entry of entries) {
    if (results.length >= MAX_FILES) return;

    const name = String(entry.name);
    const fullPath = path.join(dir, name);
    const relativePath = path.relative(root, fullPath);

    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(name)) continue;
      await walkDir(root, fullPath, results);
    } else if (entry.isFile()) {
      results.push(normalizePath(relativePath));
    }
  }
}

/**
 * Check if a buffer contains bytes that produce U+FFFD replacement characters
 * when decoded as UTF-8, indicating the content is not valid UTF-8.
 */
function hasReplacementCharacter(
  buf: Buffer,
  decoded: string,
): boolean {
  // If the buffer contains 0xEF 0xBF 0xBD (the UTF-8 encoding of U+FFFD)
  // that's a legitimate replacement character in the source.
  // But if decoded string has U+FFFD and the source bytes don't, it's invalid UTF-8.
  if (!decoded.includes("\uFFFD")) return false;

  // Re-encode and compare — if round-trip doesn't match, it was invalid
  const reEncoded = Buffer.from(decoded, "utf-8");
  return !buf.equals(reEncoded);
}
