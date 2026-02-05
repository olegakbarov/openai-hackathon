import type { Socket } from "node:net";
import type { IEventBus, AppServerEvent, HandlerContext } from "./types.js";
import type { Router } from "./router.js";

type ConnectionState = "unauthenticated" | "authenticated" | "closed";

/**
 * Per-client TCP connection state machine.
 *
 * Lifecycle: unauthenticated -> authenticated -> closed
 *
 * Read loop: accumulate data in a buffer, split on \n, parse each
 * complete line as JSON.  Handles auth gating, method dispatch, and
 * write-queue backpressure.
 */
export class ClientConnection {
  private state: ConnectionState;
  private buffer: string = "";
  private writeQueue: string[] = [];
  private draining: boolean = false;
  private eventUnsubscribe: (() => void) | null = null;

  constructor(
    private socket: Socket,
    private token: string | null,
    private router: Router,
    private eventBus: IEventBus,
    private ctx: HandlerContext,
  ) {
    // If no token is required, start authenticated immediately
    this.state = token === null ? "authenticated" : "unauthenticated";

    // If already authenticated (no-auth mode), subscribe to events right away
    if (this.state === "authenticated") {
      this.subscribeToEvents();
    }

    socket.setEncoding("utf8");

    socket.on("data", (chunk: string) => {
      this.onData(chunk);
    });

    socket.on("error", () => {
      this.transitionToClosed();
    });

    socket.on("close", () => {
      this.transitionToClosed();
    });

    socket.on("drain", () => {
      this.flushWriteQueue();
    });
  }

  // ── Public API ──

  /** Send a JSON object followed by a newline to the client. */
  send(obj: Record<string, unknown>): void {
    if (this.state === "closed") return;
    const line = JSON.stringify(obj) + "\n";
    this.enqueue(line);
  }

  /** Destroy the underlying socket and transition to closed. */
  close(): void {
    this.transitionToClosed();
    this.socket.destroy();
  }

  // ── Read loop ──

  private onData(chunk: string): void {
    if (this.state === "closed") return;

    this.buffer += chunk;

    // Process all complete lines
    let newlineIdx: number;
    while ((newlineIdx = this.buffer.indexOf("\n")) !== -1) {
      const line = this.buffer.slice(0, newlineIdx);
      this.buffer = this.buffer.slice(newlineIdx + 1);
      this.processLine(line);
    }
  }

  private processLine(line: string): void {
    if (this.state === "closed") return;

    // Skip blank lines
    const trimmed = line.trim();
    if (trimmed === "") return;

    // Parse JSON — skip silently on parse error (no response)
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      return;
    }

    // Must have a numeric id to warrant a response
    if (typeof msg.id !== "number") return;

    const id = msg.id as number;
    const method = msg.method as string | undefined;
    const params = msg.params;

    // If unauthenticated and not an auth request, reject
    if (this.state === "unauthenticated" && method !== "auth") {
      this.sendError(id, "unauthorized");
      return;
    }

    // Handle auth method
    if (method === "auth") {
      this.handleAuth(id, params);
      return;
    }

    // Dispatch to router
    if (typeof method === "string") {
      this.dispatch(id, method, params);
    }
  }

  // ── Auth ──

  private handleAuth(id: number, params: unknown): void {
    // In no-auth mode, auth always succeeds
    if (this.token === null) {
      this.transitionToAuthenticated();
      this.sendResult(id, { ok: true });
      return;
    }

    // Extract token from params — accept string or { token: string }
    let clientToken: string | undefined;
    if (typeof params === "string") {
      clientToken = params;
    } else if (
      params !== null &&
      typeof params === "object" &&
      "token" in (params as Record<string, unknown>)
    ) {
      const t = (params as Record<string, unknown>).token;
      if (typeof t === "string") {
        clientToken = t;
      }
    }

    if (clientToken !== this.token) {
      this.sendError(id, "invalid token");
      return;
    }

    this.transitionToAuthenticated();
    this.sendResult(id, { ok: true });
  }

  // ── Dispatch ──

  private dispatch(id: number, method: string, params: unknown): void {
    this.router
      .handle(method, params, this.ctx)
      .then((result) => {
        this.sendResult(id, result);
      })
      .catch((err: unknown) => {
        const message =
          err instanceof Error ? err.message : "internal error";
        this.sendError(id, message);
      });
  }

  // ── State transitions ──

  private transitionToAuthenticated(): void {
    if (this.state === "authenticated") return;
    this.state = "authenticated";
    this.subscribeToEvents();
  }

  private transitionToClosed(): void {
    if (this.state === "closed") return;
    this.state = "closed";
    this.writeQueue.length = 0;
    if (this.eventUnsubscribe) {
      this.eventUnsubscribe();
      this.eventUnsubscribe = null;
    }
  }

  private subscribeToEvents(): void {
    if (this.eventUnsubscribe) return;
    this.eventUnsubscribe = this.eventBus.subscribe(
      (event: AppServerEvent) => {
        this.send({
          method: "app-server-event",
          params: event,
        });
      },
    );
  }

  // ── Write queue with backpressure ──

  private enqueue(line: string): void {
    if (this.state === "closed") return;

    this.writeQueue.push(line);
    if (!this.draining) {
      this.flushWriteQueue();
    }
  }

  private flushWriteQueue(): void {
    this.draining = false;

    while (this.writeQueue.length > 0 && this.state !== "closed") {
      const line = this.writeQueue.shift()!;
      let ok: boolean;
      try {
        ok = this.socket.write(line);
      } catch {
        // Socket write error — transition to closed and drop remaining
        this.transitionToClosed();
        return;
      }
      if (!ok) {
        // Backpressure — wait for drain event
        this.draining = true;
        return;
      }
    }
  }

  // ── Helpers ──

  private sendResult(id: number, result: unknown): void {
    this.send({ id, result });
  }

  private sendError(id: number, message: string): void {
    this.send({ id, error: { message } });
  }
}
