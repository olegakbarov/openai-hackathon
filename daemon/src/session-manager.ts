import type {
  IEventBus,
  ISessionManager,
  IWorkspaceSession,
  WorkspaceEntry,
} from "./types.js";
import { WorkspaceSessionImpl } from "./session.js";
import { resolveCodexHome } from "./codex-home.js";
import { logDebug, logInfo } from "./logger.js";

/**
 * Manages the lifecycle of `codex app-server` child processes.
 *
 * One session per workspace. Sessions are spawned on demand (when a workspace
 * is connected) and killed when disconnected or the daemon shuts down.
 */
export class SessionManagerImpl implements ISessionManager {
  private sessions: Map<string, WorkspaceSessionImpl> = new Map();
  private readonly eventBus: IEventBus;

  constructor(eventBus: IEventBus) {
    this.eventBus = eventBus;
  }

  /**
   * Spawn a new `codex app-server` session for the given workspace.
   *
   * Resolves `CODEX_HOME` per the protocol spec (section 8), creates the
   * session, starts it (including the initialize handshake), and stores it
   * in the active sessions map.
   */
  async spawn(workspace: WorkspaceEntry): Promise<IWorkspaceSession> {
    // If there's already a live session, kill it first.
    const existing = this.sessions.get(workspace.id);
    if (existing?.alive) {
      logInfo("session-manager", "restarting session", {
        workspaceId: workspace.id,
      });
      existing.kill();
    }

    // Resolve CODEX_HOME: check parent path if this is a worktree.
    const parentPath =
      workspace.kind === "worktree" && workspace.parentId
        ? undefined // parent path lookup is done by the handler; we only have parentId
        : undefined;
    const codexHome = resolveCodexHome(workspace.path, parentPath);
    logDebug("session-manager", "resolved CODEX_HOME", {
      workspaceId: workspace.id,
      codexHome,
    });

    const session = new WorkspaceSessionImpl(
      workspace,
      this.eventBus,
      codexHome,
    );

    await session.start();
    this.sessions.set(workspace.id, session);
    logInfo("session-manager", "session started", {
      workspaceId: workspace.id,
    });
    return session;
  }

  /** Kill the session for a workspace and remove it from the map. */
  async kill(workspaceId: string): Promise<void> {
    const session = this.sessions.get(workspaceId);
    if (session) {
      logInfo("session-manager", "session killed", { workspaceId });
      session.kill();
      this.sessions.delete(workspaceId);
    }
  }

  /** Kill all active sessions. */
  async killAll(): Promise<void> {
    for (const [id, session] of this.sessions) {
      logInfo("session-manager", "session killed (shutdown)", {
        workspaceId: id,
      });
      session.kill();
      this.sessions.delete(id);
    }
  }

  /** Look up a session by workspace id. */
  get(workspaceId: string): IWorkspaceSession | undefined {
    return this.sessions.get(workspaceId);
  }
}
