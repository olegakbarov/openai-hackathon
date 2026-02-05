import * as net from "node:net";
import { ClientConnection } from "./connection.js";
import { logDebug } from "./logger.js";
import type { Router } from "./router.js";
import type {
  IEventBus,
  IWorkspaceManager,
  ISessionManager,
  IPersistence,
  HandlerContext,
} from "./types.js";

export type DaemonServerOpts = {
  host: string;
  port: number;
  token: string | null;
  router: Router;
  eventBus: IEventBus;
  workspaceManager: IWorkspaceManager;
  sessionManager: ISessionManager;
  persistence: IPersistence;
  dataDir: string;
};

/**
 * TCP server that accepts client connections and manages their lifecycle.
 *
 * On each incoming socket, a `ClientConnection` is created to handle
 * auth, framing, dispatch, and event forwarding.  All active connections
 * are tracked in a Set so they can be torn down when the server closes.
 */
export class DaemonServer {
  private server: net.Server;
  private connections: Set<ClientConnection> = new Set();
  private ctx: HandlerContext;

  constructor(private opts: DaemonServerOpts) {
    this.ctx = {
      workspaceManager: opts.workspaceManager,
      sessionManager: opts.sessionManager,
      persistence: opts.persistence,
      dataDir: opts.dataDir,
    };

    this.server = net.createServer((socket: net.Socket) => {
      this.onConnection(socket);
    });
  }

  /**
   * Bind and start listening.
   * Resolves once the server is ready to accept connections.
   */
  listen(): Promise<void> {
    return new Promise<void>((resolve, reject) => {
      this.server.once("error", reject);
      this.server.listen(this.opts.port, this.opts.host, () => {
        this.server.removeListener("error", reject);
        resolve();
      });
    });
  }

  /**
   * Stop accepting new connections, destroy all existing connections,
   * and close the server.
   */
  close(): Promise<void> {
    // Destroy all active client connections
    for (const conn of this.connections) {
      conn.close();
    }
    this.connections.clear();

    return new Promise<void>((resolve, reject) => {
      this.server.close((err) => {
        if (err) reject(err);
        else resolve();
      });
    });
  }

  /** Return the address the server is listening on, or null if not listening. */
  address(): net.AddressInfo | null {
    const addr = this.server.address();
    if (addr === null || typeof addr === "string") return null;
    return addr;
  }

  // ── Private ──

  private onConnection(socket: net.Socket): void {
    logDebug("server", "client connected", {
      remoteAddress: socket.remoteAddress ?? null,
      remotePort: socket.remotePort ?? null,
    });
    const conn = new ClientConnection(
      socket,
      this.opts.token,
      this.opts.router,
      this.opts.eventBus,
      this.ctx,
    );

    this.connections.add(conn);

    // Remove from the set when the socket closes
    const cleanup = (): void => {
      logDebug("server", "client disconnected", {
        remoteAddress: socket.remoteAddress ?? null,
        remotePort: socket.remotePort ?? null,
      });
      this.connections.delete(conn);
    };
    socket.on("close", cleanup);
    socket.on("error", cleanup);
  }
}
