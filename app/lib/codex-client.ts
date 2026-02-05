import { Socket } from "node:net";
import { logDebug, logError, logInfo, logWarn } from "./server-logger";

interface PendingCall {
  resolve: (result: unknown) => void;
  reject: (error: Error) => void;
}

interface Notification {
  method: string;
  params: unknown;
}

type NotificationHandler = (msg: Notification) => void;

/**
 * TCP JSON-RPC client for the Codex monitor daemon.
 *
 * Protocol: line-delimited JSON over TCP.
 * - Requests carry a numeric `id` and get a response with the same `id`.
 * - Server-pushed notifications carry `method` but no `id`.
 */
export class CodexClient {
  private socket: Socket | null = null;
  private nextId = 1;
  private pending = new Map<number, PendingCall>();
  private handlers: NotificationHandler[] = [];
  private buffer = "";
  private _connected = false;

  /** True while the TCP socket is open and connected. */
  get connected(): boolean {
    return this._connected;
  }

  /**
   * Open a TCP connection and optionally authenticate.
   */
  async connect(host: string, port: number, token?: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const socket = new Socket();
      this.socket = socket;

      socket.setEncoding("utf-8");
      logInfo("codex-client", "connecting", { host, port, hasToken: Boolean(token) });

      socket.on("data", (chunk: string) => {
        logDebug("codex-client", "received data chunk", {
          bytes: chunk.length,
        });
        this.buffer += chunk;
        this.drain();
      });

      socket.on("error", (err: Error) => {
        logError("codex-client", "socket error", { message: err.message });
        this._connected = false;
        // Reject all pending calls
        for (const [, p] of this.pending) {
          p.reject(err);
        }
        this.pending.clear();
        reject(err);
      });

      socket.on("close", () => {
        logWarn("codex-client", "socket closed", { pending: this.pending.size });
        this._connected = false;
        const err = new Error("remote backend disconnected");
        for (const [, p] of this.pending) {
          p.reject(err);
        }
        this.pending.clear();
        this.socket = null;
      });

      socket.connect(port, host, async () => {
        try {
          this._connected = true;
          if (token) {
            logDebug("codex-client", "auth request");
            await this.call("auth", { token });
            logInfo("codex-client", "auth ok");
          }
          logInfo("codex-client", "connected");
          resolve();
        } catch (err) {
          logError("codex-client", "connect failed", {
            message: err instanceof Error ? err.message : String(err),
          });
          reject(err);
        }
      });
    });
  }

  /**
   * Send an RPC request and await its response.
   */
  call(method: string, params: unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      if (!this.socket) {
        logWarn("codex-client", "call failed (not connected)", { method });
        return reject(new Error("not connected"));
      }
      const id = this.nextId++;
      this.pending.set(id, { resolve, reject });
      const msg = JSON.stringify({ id, method, params }) + "\n";
      logDebug("codex-client", "call -> daemon", {
        id,
        method,
        payloadBytes: msg.length,
      });
      this.socket.write(msg);
    });
  }

  /**
   * Subscribe to server-pushed notifications.
   * Returns an unsubscribe function.
   */
  onNotification(handler: NotificationHandler): () => void {
    this.handlers.push(handler);
    return () => {
      this.handlers = this.handlers.filter((h) => h !== handler);
    };
  }

  /**
   * Start a new thread in the given workspace.
   */
  async startThread(workspaceId: string): Promise<{ threadId: string }> {
    const result = await this.call("start_thread", { workspaceId });
    const threadId = extractThreadId(result);
    if (!threadId) {
      const raw = safeStringify(result);
      throw new Error(`start_thread did not return a thread id (got: ${raw})`);
    }
    return { threadId };
  }

  /**
   * Send a user message to an existing thread.
   */
  async sendMessage(
    workspaceId: string,
    threadId: string,
    text: string,
    options?: {
      accessMode?: string;
      model?: string;
      /** Structured output format passed through to the OpenAI Responses API. */
      responseFormat?: Record<string, unknown>;
    }
  ): Promise<unknown> {
    return this.call("send_user_message", {
      workspaceId,
      threadId,
      text,
      ...options,
    });
  }

  /**
   * Tear down the TCP connection.
   */
  close(): void {
    if (this.socket) {
      logInfo("codex-client", "closing socket");
      this._connected = false;
      this.socket.destroy();
      this.socket = null;
    }
  }

  // ── internal ──────────────────────────────────

  private drain(): void {
    const lines = this.buffer.split("\n");
    // Keep the last incomplete chunk in the buffer
    this.buffer = lines.pop() ?? "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(trimmed);
      } catch {
        logWarn("codex-client", "invalid json from daemon", {
          preview: trimmed.slice(0, 200),
        });
        continue; // Ignore parse errors, same as daemon behaviour
      }

      // Response to a pending call
      if (typeof msg.id === "number" && this.pending.has(msg.id)) {
        const p = this.pending.get(msg.id)!;
        this.pending.delete(msg.id);
        if (msg.error && typeof msg.error === "object") {
          logWarn("codex-client", "rpc error response", {
            id: msg.id,
            message:
              (msg.error as { message?: string }).message ?? "rpc error",
          });
          p.reject(
            new Error((msg.error as { message?: string }).message ?? "rpc error")
          );
        } else {
          logDebug("codex-client", "rpc response", { id: msg.id });
          p.resolve(msg.result);
        }
        continue;
      }

      // Server notification
      if (typeof msg.method === "string") {
        const paramsKeys =
          msg.params && typeof msg.params === "object"
            ? Object.keys(msg.params as Record<string, unknown>)
            : [];
        logDebug("codex-client", "notification", {
          method: msg.method,
          paramsKeys,
        });
        const notification: Notification = {
          method: msg.method,
          params: msg.params,
        };
        for (const h of this.handlers) {
          h(notification);
        }
      }
    }
  }
}

function extractThreadId(value: unknown): string | null {
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  if (!value || typeof value !== "object") return null;

  const obj = value as Record<string, unknown>;
  const direct = pickThreadId(obj);
  if (direct) return direct;

  const thread = obj.thread;
  if (thread && typeof thread === "object") {
    const nested = pickThreadId(thread as Record<string, unknown>);
    if (nested) return nested;
  }

  const inner = obj.result;
  if (inner && typeof inner === "object") {
    const nested = pickThreadId(inner as Record<string, unknown>);
    if (nested) return nested;
  }

  return null;
}

function pickThreadId(obj: Record<string, unknown>): string | null {
  const value = obj.threadId ?? obj.thread_id ?? obj.id;
  if (typeof value === "string") return value;
  if (typeof value === "number") return String(value);
  return null;
}

function safeStringify(value: unknown): string {
  try {
    const json = JSON.stringify(value);
    if (json && json.length > 500) return `${json.slice(0, 500)}…`;
    return json ?? String(value);
  } catch {
    return String(value);
  }
}
