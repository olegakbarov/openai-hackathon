# Codex Monitor Daemon — Server Implementation Spec

This document specifies how to **build** the daemon. For the wire protocol, data
shapes, and method signatures see `../skills/codex-jsonrpc/references/codex-jsonrpc-typescript-spec.md`.

---

## 1) Module Map

```
daemon/
├── SPEC.md                  ← you are here
├── package.json
├── tsconfig.json
├── src/
│   ├── main.ts              ← CLI entry point, arg parsing, boot
│   ├── server.ts            ← TCP server, connection accept loop
│   ├── connection.ts        ← per-client state machine (auth, dispatch, write queue)
│   ├── router.ts            ← method → handler dispatch table
│   ├── handlers/
│   │   ├── health.ts        ← ping
│   │   ├── workspaces.ts    ← list/add/connect/remove + settings + codex_bin
│   │   ├── worktrees.ts     ← add/remove/rename/rename_upstream
│   │   ├── files.ts         ← list_workspace_files, read_workspace_file
│   │   ├── settings.ts      ← get/update app_settings, get_codex_config_path
│   │   ├── proxy.ts         ← all codex app-server proxy methods
│   │   └── approval.ts      ← respond_to_server_request, remember_approval_rule
│   ├── workspace-manager.ts ← CRUD + persistence for workspace entries
│   ├── session-manager.ts   ← spawn/kill codex app-server child processes
│   ├── session.ts           ← single WorkspaceSession (child process + stdio RPC)
│   ├── event-bus.ts         ← typed pub/sub for broadcasting notifications
│   ├── persistence.ts       ← atomic JSON read/write for workspaces.json, settings.json
│   ├── codex-home.ts        ← CODEX_HOME resolution logic (§8 of protocol spec)
│   ├── git.ts               ← git CLI helpers (worktree add/remove, branch ops)
│   ├── types.ts             ← shared TypeScript types (wire shapes, internal models)
│   └── util.ts              ← sanitize branch names, path helpers, etc.
```

---

## 2) Core Abstractions

### 2.1 `DaemonServer` (server.ts)

Owns the `net.Server`. On each TCP connection, creates a `ClientConnection`.

```ts
class DaemonServer {
  private server: net.Server;
  private connections: Set<ClientConnection>;

  constructor(
    private opts: {
      host: string;
      port: number;
      token: string | null;       // null = no-auth mode
      workspaceManager: WorkspaceManager;
      sessionManager: SessionManager;
      eventBus: EventBus;
    }
  );

  listen(): Promise<void>;       // bind + listen, resolves when ready
  close(): Promise<void>;        // drain connections, close server
}
```

Lifecycle:
1. `listen()` → TCP server starts accepting.
2. On each socket → `new ClientConnection(socket, ...)`.
3. `close()` → stop accepting, destroy all sockets, kill all sessions.

### 2.2 `ClientConnection` (connection.ts)

Per-client state machine. Handles framing, auth gating, method dispatch, write queue.

```
States: UNAUTHENTICATED → AUTHENTICATED → CLOSED
```

```ts
class ClientConnection {
  private state: "unauthenticated" | "authenticated" | "closed";
  private buffer: string;
  private writeQueue: string[];
  private eventUnsubscribe: (() => void) | null;

  constructor(
    private socket: net.Socket,
    private token: string | null,    // null = auth disabled
    private router: Router,
    private eventBus: EventBus
  );
}
```

**Read loop**: same line-delimited JSON drain as the client. For each parsed message:

1. If `state === "closed"` → ignore.
2. If no numeric `id` → ignore (no response for malformed requests).
3. If `state === "unauthenticated"` and `method !== "auth"` → respond `{"error":{"message":"unauthorized"}}`.
4. If `method === "auth"` → validate token, transition to `authenticated`, subscribe to EventBus.
5. Else → dispatch to `router.handle(method, params)`, send result or error.

**Write queue**: buffer outbound lines. If `socket.write()` returns false (backpressure), pause until `drain` event. On socket error during write, transition to `closed` and drop pending.

**Event subscription**: on auth success, subscribe to `eventBus`. Forward all events as `{"method":"app-server-event","params":{...}}\n`. On close, unsubscribe.

### 2.3 `Router` (router.ts)

A dispatch table mapping method names to handler functions.

```ts
type HandlerContext = {
  workspaceManager: WorkspaceManager;
  sessionManager: SessionManager;
};

type Handler = (params: unknown, ctx: HandlerContext) => Promise<unknown>;

class Router {
  private handlers: Map<string, Handler>;

  register(method: string, handler: Handler): void;
  handle(method: string, params: unknown): Promise<unknown>;  // throws on unknown method
}
```

Unknown methods → error `"unknown method: <name>"`.

### 2.4 `WorkspaceManager` (workspace-manager.ts)

Owns the in-memory workspace list and persistence.

```ts
class WorkspaceManager {
  private workspaces: Map<string, WorkspaceEntry>;
  private persistence: Persistence;

  constructor(dataDir: string);

  load(): Promise<void>;                              // read workspaces.json
  list(): WorkspaceInfo[];                             // sorted per spec
  get(id: string): WorkspaceEntry | undefined;
  add(path: string, codexBin?: string): Promise<WorkspaceInfo>;
  remove(id: string): Promise<void>;
  updateSettings(id: string, settings: WorkspaceSettings): Promise<WorkspaceInfo>;
  updateCodexBin(id: string, codexBin?: string): Promise<WorkspaceInfo>;

  // Worktree-specific
  addWorktree(parentId: string, branch: string): Promise<WorkspaceInfo>;
  removeWorktree(id: string): Promise<void>;
  renameWorktree(id: string, branch: string): Promise<WorkspaceInfo>;

  private save(): Promise<void>;  // atomic write
}
```

**Internal `WorkspaceEntry`** extends `WorkspaceInfo` with fields not exposed on the wire (e.g., internal timestamps, session state booleans).

### 2.5 `SessionManager` (session-manager.ts)

Manages the lifecycle of `codex app-server` child processes.

```ts
class SessionManager {
  private sessions: Map<string, WorkspaceSession>;  // keyed by workspace id

  spawn(workspace: WorkspaceEntry): Promise<WorkspaceSession>;
  kill(workspaceId: string): Promise<void>;
  killAll(): Promise<void>;
  get(workspaceId: string): WorkspaceSession | undefined;
}
```

### 2.6 `WorkspaceSession` (session.ts)

Single child process wrapper. Speaks JSON-RPC over stdin/stdout to `codex app-server`.

```ts
class WorkspaceSession {
  private process: ChildProcess;
  private nextId: number;
  private pending: Map<number, { resolve, reject }>;
  private buffer: string;

  constructor(
    workspace: WorkspaceEntry,
    private eventBus: EventBus
  );

  start(): Promise<void>;       // spawn + initialize handshake (15s timeout)
  call(method: string, params: unknown): Promise<unknown>;
  respond(requestId: string | number, result: unknown): void;  // for respond_to_server_request
  kill(): void;
  readonly alive: boolean;
}
```

**Startup sequence** (inside `start()`):
1. Spawn `${codex_bin || "codex"} app-server` with:
   - `cwd` = workspace path
   - `env.CODEX_HOME` = resolved per `codex-home.ts`
   - `stdio: ["pipe", "pipe", "pipe"]`
2. Send `initialize` request (see protocol spec §9).
3. Await response with 15s timeout. On timeout → kill + throw.
4. Send `initialized` notification (no id).
5. Emit `codex/connected` event to EventBus.

**stdout read loop**:
- Line has `id` + (`result` | `error`) → resolve/reject pending.
- Line has `method` → broadcast via EventBus as `app-server-event`.
- Parse error → broadcast `codex/parseError`.

**stderr read loop**:
- Each non-empty line → broadcast `codex/stderr`.

**Process exit**:
- On `exit` event → reject all pending, emit `codex/disconnected`, clean up.

### 2.7 `EventBus` (event-bus.ts)

Typed pub/sub. Decouples sessions from connections.

```ts
type EventPayload = {
  method: string;
  params: { workspace_id: string; message: Record<string, unknown> };
};

class EventBus {
  subscribe(handler: (event: EventPayload) => void): () => void;
  emit(event: EventPayload): void;
}
```

Implemented as a simple listener array. No persistence, no replay — events are fire-and-forget.

### 2.8 `Persistence` (persistence.ts)

Atomic JSON file read/write.

```ts
class Persistence {
  constructor(private dataDir: string);

  readJSON<T>(filename: string, fallback: T): Promise<T>;
  writeJSON(filename: string, data: unknown): Promise<void>;  // write-tmp + rename
}
```

`writeJSON` must be atomic: write to `<filename>.tmp`, then `fs.rename()`. This prevents corruption on crash.

---

## 3) Startup Flow (`main.ts`)

```
1. Parse CLI args (--listen, --data-dir, --token, --insecure-no-auth)
2. Validate: require token OR --insecure-no-auth, else exit(1)
3. Ensure dataDir exists (mkdir -p)
4. Create Persistence(dataDir)
5. Create WorkspaceManager(dataDir) → load()
6. Create EventBus()
7. Create SessionManager()
8. Create Router() → register all handlers
9. Create DaemonServer({ host, port, token, ... }) → listen()
10. Log: "codex-monitor-daemon listening on <host>:<port>"
11. Handle SIGINT/SIGTERM → server.close() + sessionManager.killAll() → exit(0)
```

---

## 4) Method → Handler Mapping

| Method | Handler file | Notes |
|---|---|---|
| `ping` | health.ts | Return `{ ok: true }` |
| `list_workspaces` | workspaces.ts | Sort by sortOrder → name |
| `is_workspace_path_dir` | workspaces.ts | `fs.stat` check |
| `add_workspace` | workspaces.ts | Validate dir + persist + spawn session |
| `connect_workspace` | workspaces.ts | Spawn session if not connected |
| `remove_workspace` | workspaces.ts | Kill session + remove children + persist |
| `update_workspace_settings` | workspaces.ts | Merge + persist |
| `update_workspace_codex_bin` | workspaces.ts | Update + persist |
| `add_worktree` | worktrees.ts | Git worktree add + persist + spawn |
| `remove_worktree` | worktrees.ts | Git worktree remove + kill + persist |
| `rename_worktree` | worktrees.ts | Git branch -m + update path + respawn |
| `rename_worktree_upstream` | worktrees.ts | Git push + set-upstream |
| `list_workspace_files` | files.ts | Walk with exclusions, cap 20k |
| `read_workspace_file` | files.ts | Path traversal guard + size cap |
| `get_app_settings` | settings.ts | Merge config.toml flags |
| `update_app_settings` | settings.ts | Write config.toml + persist |
| `get_codex_config_path` | settings.ts | Resolve CODEX_HOME + /config.toml |
| `start_thread` | proxy.ts | Forward to session `thread/start` |
| `resume_thread` | proxy.ts | Forward to session `thread/resume` |
| `list_threads` | proxy.ts | Forward to session `thread/list` |
| `archive_thread` | proxy.ts | Forward to session `thread/archive` |
| `send_user_message` | proxy.ts | Build input array + accessMode mapping + forward `turn/start` |
| `turn_interrupt` | proxy.ts | Forward to session `turn/interrupt` |
| `start_review` | proxy.ts | Forward to session `review/start` |
| `model_list` | proxy.ts | Forward to session `model/list` |
| `collaboration_mode_list` | proxy.ts | Forward to session `collaborationMode/list` |
| `account_rate_limits` | proxy.ts | Forward to session `account/rateLimits/read` |
| `skills_list` | proxy.ts | Forward to session `skills/list` |
| `respond_to_server_request` | approval.ts | Forward raw response to session |
| `remember_approval_rule` | approval.ts | Lock file + append to rules |

---

## 5) Proxy Handler Pattern

All `proxy.ts` handlers follow the same shape:

```ts
async function proxyHandler(params: unknown, ctx: HandlerContext): Promise<unknown> {
  const { workspaceId, ...rest } = params as { workspaceId: string };
  const session = ctx.sessionManager.get(workspaceId);
  if (!session?.alive) throw new Error("workspace not connected");
  return session.call("<app-server-method>", buildPayload(rest));
}
```

The only exception is `send_user_message` which has complex input/accessMode mapping logic (see protocol spec §7). That transformation happens entirely in the handler before forwarding to `turn/start`.

---

## 6) Error Strategy

All errors are strings on the wire: `{"error":{"message":"..."}}`.

**Internal error categories**:

| Category | Example message | HTTP-like code |
|---|---|---|
| Auth | `"unauthorized"`, `"invalid token"` | 401 |
| Not found | `"workspace not found"` | 404 |
| Validation | `"Workspace path must be a folder."` | 400 |
| Conflict | `"Remote branch already exists."` | 409 |
| Internal | `"codex app-server crashed"` | 500 |
| Timeout | `"initialize timed out"` | 504 |

The router wraps every handler in try/catch. Thrown `Error` objects have their `.message` serialized. Unknown exceptions become `"internal error"`.

**Important**: error messages must match the Rust daemon exactly for client compatibility (see protocol spec for exact strings).

---

## 7) Concurrency Model

The daemon is **single-threaded** (Node.js event loop). No mutexes needed for in-memory state. But:

- **File I/O** (persistence, file walks) → use async `fs.promises` throughout. Never block the event loop.
- **Child process I/O** → streams are inherently async.
- **Multiple clients** can issue concurrent requests. Since JS is single-threaded, handlers run to the first `await` atomically. This is sufficient — no request modifies state in a way that requires multi-step atomicity beyond what `await save()` provides.
- **Write serialization**: persistence writes should be serialized (queue pattern) to prevent concurrent `writeJSON` calls from racing on the same file. Simple approach: chain writes via a promise.

```ts
class Persistence {
  private writeChain: Promise<void> = Promise.resolve();

  writeJSON(filename: string, data: unknown): Promise<void> {
    this.writeChain = this.writeChain.then(() => this._write(filename, data));
    return this.writeChain;
  }
}
```

---

## 8) Configuration & Defaults

| Setting | CLI flag | Env var | Default |
|---|---|---|---|
| Listen address | `--listen` | — | `127.0.0.1:4732` |
| Data directory | `--data-dir` | `XDG_DATA_HOME` | `~/.local/share/codex-monitor-daemon` |
| Auth token | `--token` | `CODEX_MONITOR_DAEMON_TOKEN` | required unless `--insecure-no-auth` |
| No auth | `--insecure-no-auth` | — | `false` |

CLI parsing: use `process.argv` manual parsing (no dependency needed for 4 flags) or `commander` / `parseArgs` from `node:util` (Node 18.3+).

---

## 9) Build & Run

```json
// daemon/package.json
{
  "name": "codex-monitor-daemon",
  "type": "module",
  "bin": { "codex-monitor-daemon": "./dist/main.js" },
  "scripts": {
    "build": "tsc",
    "dev": "tsx src/main.ts",
    "start": "node dist/main.js"
  },
  "devDependencies": {
    "typescript": "^5.7",
    "tsx": "^4"
  }
}
```

Zero runtime dependencies. Everything is `node:net`, `node:fs`, `node:child_process`, `node:path`, `node:os`, `node:crypto`.

---

## 10) Implementation Phases

Build in this order. Each phase produces a testable, runnable daemon.

### Phase 1 — Skeleton (TCP + auth + ping)

**Files**: `main.ts`, `server.ts`, `connection.ts`, `router.ts`, `event-bus.ts`, `types.ts`, `handlers/health.ts`

**What works after this phase**:
```
$ node dist/main.js --insecure-no-auth
# listening on 127.0.0.1:4732

$ echo '{"id":1,"method":"ping","params":{}}' | nc localhost 4732
# {"id":1,"result":{"ok":true}}
```

Validates: TCP accept, framing, dispatch, response serialization.

### Phase 2 — Workspace CRUD + persistence

**Files**: `workspace-manager.ts`, `persistence.ts`, `util.ts`, `handlers/workspaces.ts`

**What works**: `list_workspaces`, `add_workspace`, `remove_workspace`, `connect_workspace`, `update_workspace_settings`, `update_workspace_codex_bin`, `is_workspace_path_dir`. Data persists across restarts.

### Phase 3 — Session spawning + event broadcasting

**Files**: `session-manager.ts`, `session.ts`, `codex-home.ts`, `handlers/proxy.ts`

**What works**: `add_workspace` spawns a real `codex app-server`. `start_thread` + `send_user_message` work. Events broadcast to all connected clients. This is the **end-to-end milestone** — the existing `CodexClient` + `generateUI` server function can talk to the daemon.

### Phase 4 — Worktree management

**Files**: `git.ts`, `handlers/worktrees.ts`

**What works**: `add_worktree`, `remove_worktree`, `rename_worktree`, `rename_worktree_upstream`. Full git worktree lifecycle.

### Phase 5 — File operations + settings + approval

**Files**: `handlers/files.ts`, `handlers/settings.ts`, `handlers/approval.ts`

**What works**: All remaining methods. Feature-complete daemon.

---

## 11) Testing Strategy

### Unit tests (per module)

- `persistence.test.ts` — atomic write, read fallback, concurrent writes don't corrupt.
- `connection.test.ts` — auth state machine, framing edge cases (partial lines, blank lines, parse errors).
- `router.test.ts` — dispatch, unknown method error.
- `workspace-manager.test.ts` — CRUD operations, sort order, worktree parent/child relationships.
- `codex-home.test.ts` — resolution priority (.codexmonitor > env > default).
- `git.test.ts` — command construction (mock `child_process.execFile`).

### Integration tests

- **TCP round-trip**: spin up daemon on random port, connect real `CodexClient`, call `ping`, `add_workspace`, verify responses.
- **Session mock**: stub `codex app-server` with a simple stdin/stdout echo process, verify events broadcast.
- **Persistence round-trip**: start daemon, add workspaces, kill, restart, verify `list_workspaces` returns same data.

### Smoke test

```bash
# Terminal 1: start daemon
node dist/main.js --insecure-no-auth --listen 127.0.0.1:0

# Terminal 2: use existing CodexClient
node -e "
  import { CodexClient } from '../app/lib/codex-client.ts';
  const c = new CodexClient();
  await c.connect('127.0.0.1', PORT);
  console.log(await c.call('ping', {}));
  console.log(await c.call('list_workspaces', {}));
  c.close();
"
```

---

## 12) Key Design Decisions

### Why zero dependencies?

The daemon is a long-running process with a simple protocol. Node built-ins cover
TCP, child processes, filesystem, and crypto (for UUIDs). Fewer deps = fewer
supply-chain risks and faster startup.

### Why not JSON-RPC 2.0?

Protocol compatibility with the existing Rust daemon. The wire format omits the
`"jsonrpc":"2.0"` field and uses a simplified error shape. We match it exactly.

### Why atomic file writes?

The daemon writes `workspaces.json` after every mutation. A crash mid-write
without atomicity would corrupt the file. Write-to-temp + rename is the standard
approach and costs nothing.

### Why serialize persistence writes?

Two concurrent handlers could both call `save()`. Without serialization, the
second write could start before the first `rename()`, causing the first write's
data to be lost. A simple promise chain prevents this.

### Why a separate Session class (not inline in handlers)?

Each session manages a child process, pending RPC map, and stdio buffering.
That's enough state to warrant its own class. It also makes mocking easy for
tests — swap the real session for a stub.
