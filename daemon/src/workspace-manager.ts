import * as fs from "node:fs/promises";
import * as path from "node:path";

import type {
  IPersistence,
  IWorkspaceManager,
  WorkspaceEntry,
  WorkspaceInfo,
  WorkspaceSettings,
} from "./types.js";
import { newId, sanitizeBranch, uniqueName, workspaceName } from "./util.js";
import { logDebug, logInfo } from "./logger.js";

const WORKSPACES_FILE = "workspaces.json";

/**
 * Manages the in-memory workspace list and its on-disk persistence.
 *
 * All mutating operations update the in-memory map first and then persist
 * to `workspaces.json` via the injected `IPersistence`.
 */
export class WorkspaceManager implements IWorkspaceManager {
  private workspaces: Map<string, WorkspaceEntry> = new Map();

  constructor(
    private readonly persistence: IPersistence,
    private readonly dataDir: string,
  ) {}

  // ── Public API ──

  /** Load workspace entries from disk into the in-memory map. */
  async load(): Promise<void> {
    const entries = await this.persistence.readJSON<WorkspaceEntry[]>(
      WORKSPACES_FILE,
      [],
    );
    this.workspaces.clear();
    for (const entry of entries) {
      // Ensure connected is always false on load (runtime state, not persisted).
      entry.connected = false;
      this.workspaces.set(entry.id, entry);
    }
    logInfo("workspace-manager", "loaded workspaces", {
      count: this.workspaces.size,
    });
  }

  /**
   * Return all workspaces sorted by:
   *  1. `settings.sortOrder` ascending (null / undefined last)
   *  2. `name` lexicographically
   */
  list(): WorkspaceInfo[] {
    const entries = Array.from(this.workspaces.values());
    entries.sort((a, b) => {
      const aOrder = a.settings.sortOrder ?? null;
      const bOrder = b.settings.sortOrder ?? null;

      if (aOrder !== null && bOrder !== null) return aOrder - bOrder;
      if (aOrder !== null) return -1;
      if (bOrder !== null) return 1;

      return a.name.localeCompare(b.name);
    });
    return entries;
  }

  /** Look up a workspace by id. */
  get(id: string): WorkspaceEntry | undefined {
    return this.workspaces.get(id);
  }

  /**
   * Add a new main workspace.
   *
   * @param dirPath Absolute path that must point to an existing directory.
   * @param codexBin Optional custom codex binary path.
   * @throws If `dirPath` is not a directory.
   */
  async add(dirPath: string, codexBin?: string): Promise<WorkspaceInfo> {
    // Validate that the path is an existing directory.
    let stat: Awaited<ReturnType<typeof fs.stat>>;
    try {
      stat = await fs.stat(dirPath);
    } catch {
      throw new Error("Workspace path must be a folder.");
    }
    if (!stat.isDirectory()) {
      throw new Error("Workspace path must be a folder.");
    }

    const entry: WorkspaceEntry = {
      id: newId(),
      name: workspaceName(dirPath),
      path: dirPath,
      connected: false,
      codex_bin: codexBin ?? null,
      kind: "main",
      parentId: null,
      worktree: null,
      settings: {
        sidebarCollapsed: false,
      },
    };

    this.workspaces.set(entry.id, entry);
    await this.save();
    logInfo("workspace-manager", "workspace added", {
      id: entry.id,
      path: entry.path,
      kind: entry.kind,
    });
    return entry;
  }

  /**
   * Remove a main workspace and all its child worktrees.
   *
   * - Worktree entries must be removed via `removeWorktree`.
   * - If any child removal fails, an aggregate error is thrown and the
   *   parent workspace is NOT removed.
   */
  async remove(id: string): Promise<void> {
    const entry = this.workspaces.get(id);
    if (!entry) throw new Error("workspace not found");

    if (entry.kind === "worktree") {
      throw new Error("Use remove_worktree for worktree agents.");
    }

    // Find child worktrees.
    const children = Array.from(this.workspaces.values()).filter(
      (w) => w.parentId === id,
    );

    const errors: string[] = [];
    for (const child of children) {
      try {
        await this.removeWorktree(child.id);
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        errors.push(`\n- ${child.id}: ${msg}`);
      }
    }

    if (errors.length > 0) {
      throw new Error(
        "Failed to remove one or more worktrees; parent workspace was not removed." +
          errors.join(""),
      );
    }

    this.workspaces.delete(id);
    await this.save();
    logInfo("workspace-manager", "workspace removed", {
      id,
      kind: entry.kind,
    });
  }

  /** Merge partial settings into an existing workspace entry. */
  async updateSettings(
    id: string,
    settings: Partial<WorkspaceSettings>,
  ): Promise<WorkspaceInfo> {
    const entry = this.workspaces.get(id);
    if (!entry) throw new Error("workspace not found");

    entry.settings = { ...entry.settings, ...settings };
    await this.save();
    logDebug("workspace-manager", "workspace settings updated", {
      id,
      settings,
    });
    return entry;
  }

  /** Update the custom codex binary path for a workspace. */
  async updateCodexBin(
    id: string,
    codexBin?: string,
  ): Promise<WorkspaceInfo> {
    const entry = this.workspaces.get(id);
    if (!entry) throw new Error("workspace not found");

    entry.codex_bin = codexBin ?? null;
    await this.save();
    logInfo("workspace-manager", "workspace codex bin updated", {
      id,
      codexBin: codexBin ?? null,
    });
    return entry;
  }

  /**
   * Register a new worktree entry under a parent workspace.
   *
   * This only manages the data model. Actual `git worktree add` is
   * performed by the handler.
   *
   * @returns The newly created WorkspaceEntry (kind="worktree").
   */
  async addWorktree(
    parentId: string,
    branch: string,
  ): Promise<WorkspaceInfo> {
    const parent = this.workspaces.get(parentId);
    if (!parent) throw new Error("workspace not found");
    if (parent.kind !== "main") {
      throw new Error("Parent must be a main workspace.");
    }

    // Build a filesystem-safe worktree directory path.
    const sanitized = sanitizeBranch(branch);
    const worktreeBase = path.join(this.dataDir, "worktrees", parentId);
    await fs.mkdir(worktreeBase, { recursive: true });

    // Determine a unique directory name within the worktree base.
    // We read the directory listing synchronously-ish to feed into uniqueName.
    let existingNames: Set<string>;
    try {
      const entries = await fs.readdir(worktreeBase);
      existingNames = new Set(entries);
    } catch {
      existingNames = new Set();
    }

    const dirName = uniqueName(sanitized, (name) => existingNames.has(name));
    const worktreePath = path.join(worktreeBase, dirName);

    const entry: WorkspaceEntry = {
      id: newId(),
      name: workspaceName(branch),
      path: worktreePath,
      connected: false,
      codex_bin: parent.codex_bin,
      kind: "worktree",
      parentId,
      worktree: { branch },
      settings: {
        sidebarCollapsed: false,
      },
    };

    this.workspaces.set(entry.id, entry);
    await this.save();
    logInfo("workspace-manager", "worktree added", {
      id: entry.id,
      parentId,
      branch,
      path: entry.path,
    });
    return entry;
  }

  /** Remove a worktree entry from the data model. */
  async removeWorktree(id: string): Promise<void> {
    const entry = this.workspaces.get(id);
    if (!entry) throw new Error("workspace not found");
    if (entry.kind !== "worktree") {
      throw new Error("Not a worktree workspace.");
    }

    this.workspaces.delete(id);
    await this.save();
    logInfo("workspace-manager", "worktree removed", { id });
  }

  /** Rename a worktree entry (update branch and derived name). */
  async renameWorktree(
    id: string,
    branch: string,
  ): Promise<WorkspaceInfo> {
    const entry = this.workspaces.get(id);
    if (!entry) throw new Error("workspace not found");
    if (entry.kind !== "worktree") {
      throw new Error("Not a worktree workspace.");
    }

    entry.worktree = { branch };
    entry.name = workspaceName(branch);
    await this.save();
    logInfo("workspace-manager", "worktree renamed", { id, branch });
    return entry;
  }

  /**
   * Validate state for an upstream rename operation.
   *
   * Actual git operations (push, set-upstream-to) are handled by the
   * handler / git helper layer. This is a pass-through validation.
   */
  async renameWorktreeUpstream(
    id: string,
    _oldBranch: string,
    _newBranch: string,
  ): Promise<void> {
    const entry = this.workspaces.get(id);
    if (!entry) throw new Error("workspace not found");
    if (entry.kind !== "worktree") {
      throw new Error("Not a worktree workspace.");
    }
    // Validation only — git ops done by handler.
  }

  /** Set runtime connected flag (not persisted). */
  setConnected(id: string, connected: boolean): void {
    const entry = this.workspaces.get(id);
    if (entry) {
      entry.connected = connected;
      logDebug("workspace-manager", "workspace connection updated", {
        id,
        connected,
      });
    }
  }

  // ── Private ──

  /** Persist the full workspace list to disk. */
  private async save(): Promise<void> {
    const entries = Array.from(this.workspaces.values());
    await this.persistence.writeJSON(WORKSPACES_FILE, entries);
  }
}
