import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { createInterface } from "node:readline";

import type {
  IEventBus,
  IWorkspaceSession,
  WorkspaceEntry,
} from "./types.js";
import { logDebug, logInfo, logWarn } from "./logger.js";

const INITIALIZE_TIMEOUT_MS = 15_000;

/**
 * Wraps a single `codex app-server` child process.
 *
 * Speaks line-delimited JSON-RPC over stdin/stdout.
 * Broadcasts app-server events and stderr output through the EventBus.
 */
export class WorkspaceSessionImpl implements IWorkspaceSession {
  private process: ChildProcess | null = null;
  private nextId = 2; // id 1 is reserved for the initialize handshake
  private pending: Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }> =
    new Map();
  private _alive = false;
  private readonly _workspaceId: string;
  private readonly workspace: WorkspaceEntry;
  private readonly eventBus: IEventBus;
  private readonly codexHome: string;

  constructor(
    workspace: WorkspaceEntry,
    eventBus: IEventBus,
    codexHome: string,
  ) {
    this.workspace = workspace;
    this._workspaceId = workspace.id;
    this.eventBus = eventBus;
    this.codexHome = codexHome;
  }

  // ── Public API ──

  get alive(): boolean {
    return this._alive;
  }

  get workspaceId(): string {
    return this._workspaceId;
  }

  /**
   * Spawn `codex app-server`, perform the initialize handshake (15 s timeout),
   * send the `initialized` notification, and emit `codex/connected`.
   */
  async start(): Promise<void> {
    const bin = this.workspace.codex_bin || "codex";
    logInfo("session", "spawning app-server", {
      workspaceId: this._workspaceId,
      bin,
      cwd: this.workspace.path,
      codexHome: this.codexHome,
    });

    const child = spawn(bin, ["app-server"], {
      cwd: this.workspace.path,
      env: { ...process.env, CODEX_HOME: this.codexHome },
      stdio: ["pipe", "pipe", "pipe"],
    });

    this.process = child;
    this._alive = true;

    // Wire up exit handling early so we catch crashes during init.
    child.on("exit", (code, signal) => this.onExit(code, signal));
    child.on("error", (err) => this.onExit(null, null, err));

    // Set up stdout and stderr readers.
    this.setupStdoutReader(child);
    this.setupStderrReader(child);

    // Perform initialize handshake.
    await this.initializeHandshake(child);

    // Send `initialized` notification (no id).
    this.writeLine(JSON.stringify({ method: "initialized" }));

    // Emit codex/connected event to all subscribers.
    logInfo("session", "app-server connected", {
      workspaceId: this._workspaceId,
    });
    this.eventBus.emit({
      workspace_id: this._workspaceId,
      message: {
        method: "codex/connected",
        params: { workspaceId: this._workspaceId },
      },
    });
  }

  /**
   * Send an RPC request to the app-server and return the result.
   * Rejects if the process is dead or the app-server returns an error.
   */
  call(method: string, params: unknown): Promise<unknown> {
    return new Promise<unknown>((resolve, reject) => {
      if (!this._alive || !this.process?.stdin?.writable) {
        logDebug("session", "call failed (not connected)", {
          workspaceId: this._workspaceId,
          method,
        });
        reject(new Error("workspace not connected"));
        return;
      }

      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });

      const message = JSON.stringify({ id, method, params });
      logDebug("session", "call -> app-server", {
        workspaceId: this._workspaceId,
        id,
        method,
      });
      this.writeLine(message);
    });
  }

  /**
   * Write a response back to the app-server (used for `respond_to_server_request`).
   */
  respond(requestId: string | number, result: unknown): void {
    if (!this._alive || !this.process?.stdin?.writable) {
      throw new Error("workspace not connected");
    }

    const message = JSON.stringify({ id: requestId, result });
    logDebug("session", "respond -> app-server", {
      workspaceId: this._workspaceId,
      id: requestId,
    });
    this.writeLine(message);
  }

  /** Kill the child process. */
  kill(): void {
    if (this.process) {
      this._alive = false;
      logDebug("session", "killing app-server", {
        workspaceId: this._workspaceId,
      });
      this.process.kill();
      this.process = null;
    }
  }

  // ── Private ──

  /**
   * Send the `initialize` request (id: 1) and wait for its response.
   * Times out after 15 seconds — kills the child and throws.
   */
  private initializeHandshake(child: ChildProcess): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      logInfo("session", "initialize handshake start", {
        workspaceId: this._workspaceId,
        timeoutMs: INITIALIZE_TIMEOUT_MS,
      });
      const timer = setTimeout(() => {
        this.pending.delete(1);
        child.kill();
        this._alive = false;
        logWarn("session", "initialize timed out", {
          workspaceId: this._workspaceId,
          timeoutMs: INITIALIZE_TIMEOUT_MS,
        });
        reject(new Error("initialize timed out"));
      }, INITIALIZE_TIMEOUT_MS);

      this.pending.set(1, {
        resolve: () => {
          clearTimeout(timer);
          logInfo("session", "initialize ok", {
            workspaceId: this._workspaceId,
          });
          resolve();
        },
        reject: (err: Error) => {
          clearTimeout(timer);
          logWarn("session", "initialize failed", {
            workspaceId: this._workspaceId,
            error: err.message,
          });
          reject(err);
        },
      });

      const initRequest = JSON.stringify({
        id: 1,
        method: "initialize",
        params: {
          clientInfo: {
            name: "codex_monitor",
            title: "CodexMonitor",
            version: "daemon-0.1.0",
          },
        },
      });

      logInfo("session", "initialize -> app-server", {
        workspaceId: this._workspaceId,
      });
      this.writeLine(initRequest);
    });
  }

  /**
   * Read line-delimited JSON from stdout.
   *
   * - Lines with `id` + (`result` | `error`): resolve/reject a pending call.
   * - Lines with `method`: broadcast as an app-server-event.
   * - Parse errors: broadcast `codex/parseError`.
   */
  private setupStdoutReader(child: ChildProcess): void {
    if (!child.stdout) return;

    const rl = createInterface({ input: child.stdout });

    rl.on("line", (line: string) => {
      if (!line.trim()) return;

      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(line) as Record<string, unknown>;
      } catch (err: unknown) {
        // Parse error — broadcast codex/parseError.
        logWarn("session", "stdout parse error", {
          workspaceId: this._workspaceId,
          error: err instanceof Error ? err.message : String(err),
          preview: line.slice(0, 200),
        });
        this.eventBus.emit({
          workspace_id: this._workspaceId,
          message: {
            method: "codex/parseError",
            params: {
              error: err instanceof Error ? err.message : String(err),
              raw: line,
            },
          },
        });
        return;
      }

      // Response to a pending call.
      if (
        typeof msg.id === "number" &&
        ("result" in msg || "error" in msg)
      ) {
        const pending = this.pending.get(msg.id);
        if (pending) {
          this.pending.delete(msg.id);
          if ("error" in msg) {
            const errObj = msg.error as { message?: string } | undefined;
            logWarn("session", "response error from app-server", {
              workspaceId: this._workspaceId,
              id: msg.id,
              message: errObj?.message ?? "unknown app-server error",
            });
            pending.reject(
              new Error(errObj?.message ?? "unknown app-server error"),
            );
          } else {
            logDebug("session", "response ok from app-server", {
              workspaceId: this._workspaceId,
              id: msg.id,
            });
            pending.resolve(msg.result);
          }
        }
        return;
      }

      // Notification from app-server.
      if (typeof msg.method === "string") {
        const summary = summarizeAppServerEvent(msg.method, msg.params);
        logDebug("session", "notification from app-server", {
          workspaceId: this._workspaceId,
          method: msg.method,
          ...summary,
        });
        this.eventBus.emit({
          workspace_id: this._workspaceId,
          message: msg,
        });
        return;
      }
    });
  }

  /**
   * Read stderr line by line, emitting each non-empty line as
   * a `codex/stderr` event.
   */
  private setupStderrReader(child: ChildProcess): void {
    if (!child.stderr) return;

    const rl = createInterface({ input: child.stderr });

    rl.on("line", (line: string) => {
      if (!line.trim()) return;

      logWarn("session", "stderr from app-server", {
        workspaceId: this._workspaceId,
        message: line.slice(0, 500),
      });
      this.eventBus.emit({
        workspace_id: this._workspaceId,
        message: {
          method: "codex/stderr",
          params: { message: line },
        },
      });
    });
  }

  /** Handle child process exit: reject all pending, emit disconnected. */
  private onExit(
    code: number | null = null,
    signal: NodeJS.Signals | null = null,
    err?: Error,
  ): void {
    if (!this._alive) return; // Already cleaned up (e.g. explicit kill()).
    this._alive = false;
    logWarn("session", "app-server exited", {
      workspaceId: this._workspaceId,
      pending: this.pending.size,
      code,
      signal,
      error: err?.message ?? null,
    });

    // Reject all pending calls.
    for (const [id, { reject }] of this.pending) {
      reject(new Error("codex app-server crashed"));
      this.pending.delete(id);
    }

    // Emit codex/disconnected event.
    this.eventBus.emit({
      workspace_id: this._workspaceId,
      message: {
        method: "codex/disconnected",
        params: { workspaceId: this._workspaceId },
      },
    });

    this.process = null;
  }

  /** Write a line to the child process stdin. */
  private writeLine(line: string): void {
    if (this.process?.stdin?.writable) {
      this.process.stdin.write(line + "\n");
    }
  }
}

function summarizeAppServerEvent(
  method: string,
  params: unknown,
): Record<string, unknown> {
  if (!params || typeof params !== "object") return {};
  const p = params as Record<string, unknown>;
  const summary: Record<string, unknown> = {
    paramKeys: Object.keys(p),
  };

  if (method.startsWith("item/")) {
    const item = p.item as Record<string, unknown> | undefined;
    if (item && typeof item === "object") {
      summary.itemType =
        typeof item.type === "string" ? item.type : null;
      summary.itemId = typeof item.id === "string" ? item.id : null;
    }
    if (typeof p.delta === "string") {
      summary.deltaLength = p.delta.length;
    }
  }

  if (method.startsWith("turn/")) {
    const err =
      typeof p.error === "string"
        ? p.error
        : typeof p.message === "string"
        ? p.message
        : null;
    if (err) summary.error = err;
  }

  return summary;
}
