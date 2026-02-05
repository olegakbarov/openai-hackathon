# Codex Remote Backend (Daemon) — TypeScript Implementation Spec

This document specifies a TypeScript/Node.js re-implementation of CodexMonitor’s “remote backend” daemon and its matching client.

It is designed to be protocol-compatible with the existing Rust implementation:

- Daemon: `../codexmonitor/src-tauri/src/bin/codex_monitor_daemon.rs`
- Desktop client: `../codexmonitor/src-tauri/src/remote_backend.rs`
- Underlying Codex transport (local): `codex app-server` JSON-over-stdio (`../codexmonitor/src-tauri/src/backend/app_server.rs`)

---

## 1) Goals / Non-goals

### Goals

- Provide a TCP server that exposes a **line-delimited JSON-RPC-ish** API used by CodexMonitor to:
  - manage workspaces/worktrees
  - spawn and manage `codex app-server` sessions per workspace
  - proxy a subset of Codex app-server operations (threads/turns/reviews/models/skills)
  - broadcast Codex app-server events to connected clients
- Match message formats, method names, parameter shapes, and error messages closely enough for existing clients to interoperate.

### Non-goals

- Implement the full Codex app-server protocol; the daemon mostly proxies it.
- Implement the desktop UI or Tauri IPC.
- Support every platform nuance; the baseline is the Rust daemon behavior (Linux-ish defaults, but should run on macOS/Windows if Node + git + codex exist).

---

## 2) Runtime & Dependencies

### Runtime

- Node.js 18+ (recommend 20+).

### Required executables

- `codex` CLI available on PATH (or set per-workspace `codex_bin`).
- `git` CLI available on PATH.

### Node dependencies (recommended, not mandatory)

- `uuid` (or `crypto.randomUUID()` in Node 19+)
- File walking:
  - either implement a custom `fs.readdir` recursion
  - or use `fast-glob` / `@nodelib/fs.walk` / similar

No external JSON-RPC library is required; the protocol is simple and deviates from JSON-RPC 2.0 (no `"jsonrpc": "2.0"` field, responses are simplified).

---

## 3) Transport & Message Framing

### Transport

- TCP server listening on an address like `127.0.0.1:4732` by default.

### Framing

- **One JSON object per line** (`\n` delimited).
- Server must treat blank lines as no-ops.
- On JSON parse errors: **ignore the line** (no response).

---

## 4) Daemon RPC Protocol (TCP)

### Request

```json
{ "id": 2, "method": "list_workspaces", "params": {} }
```

Constraints (match Rust behavior):

- `id` is expected to be a JSON number that fits in a JS safe integer range.
- `method` is a string.
- `params` may be an object or `null` (some methods accept other shapes; see auth).

### Response (success)

```json
{ "id": 2, "result": { "ok": true } }
```

### Response (error)

```json
{ "id": 2, "error": { "message": "unauthorized" } }
```

Important: if the request has no numeric `id`, the daemon **does not respond**.

### Notifications (server → client)

Notifications have no `id`:

```json
{"method":"app-server-event","params":{...}}
```

Implemented notifications:

- `app-server-event`: `params` is an `AppServerEvent` (snake `workspace_id` field).
- `terminal-output`: `params` is `TerminalOutput` (camel `workspaceId` / `terminalId`).

---

## 5) Auth

Auth is daemon-level access control for the TCP API (it is **not** Codex model auth).

### Daemon startup

- If started with a token (CLI `--token` or env `CODEX_MONITOR_DAEMON_TOKEN`), the connection starts unauthenticated.
- If started with `--insecure-no-auth`, auth is disabled (dev only).

### Handshake

If auth is enabled, the **first request must be** `auth`:

```json
{ "id": 1, "method": "auth", "params": { "token": "my-secret" } }
```

Accepted `params` formats:

- string: `"params": "my-secret"`
- object: `"params": {"token":"my-secret"}`

Server behavior:

- Any non-`auth` request before authentication → error `"unauthorized"`.
- Wrong token → error `"invalid token"`.
- Success → `{"result":{"ok":true}}` and begin streaming notifications to the client.

---

## 6) Data Model (wire shapes)

### WorkspaceKind

- `"main"` or `"worktree"`

### WorkspaceSettings

```ts
type WorkspaceSettings = {
  sidebarCollapsed: boolean;
  sortOrder?: number | null;
  groupId?: string | null;
  gitRoot?: string | null;
};
```

### WorktreeInfo

```ts
type WorktreeInfo = { branch: string };
```

### WorkspaceInfo (returned by many methods)

Note: `codex_bin` uses snake_case (compat).

```ts
type WorkspaceInfo = {
  id: string;
  name: string;
  path: string;
  connected: boolean;
  codex_bin?: string | null;
  kind?: "main" | "worktree";
  parentId?: string | null;
  worktree?: WorktreeInfo | null;
  settings: WorkspaceSettings;
};
```

### AppSettings (wire uses camelCase keys)

This is large; persist and return it as a JSON object compatible with CodexMonitor.
At minimum, include:

```ts
type AppSettings = {
  codexBin: string | null;
  backendMode: "local" | "remote";
  remoteBackendHost: string;
  remoteBackendToken: string | null;
  defaultAccessMode: "read-only" | "current" | "full-access";
  experimentalCollabEnabled: boolean;
  experimentalCollaborationModesEnabled: boolean;
  experimentalSteerEnabled: boolean;
  experimentalUnifiedExecEnabled: boolean;
  // plus remaining UI prefs…
};
```

### AppServerEvent notification payload

```ts
type AppServerEvent = {
  workspace_id: string;
  message: Record<string, unknown>; // raw Codex app-server JSON message
};
```

---

## 7) Daemon Public Methods

All method names and param keys must match exactly.

### Health

- `ping` → `{ ok: true }`

### Workspaces

- `list_workspaces` → `WorkspaceInfo[]`
  - Sorting: by `settings.sortOrder` (null/undefined last), then by `name` lexicographically.

- `is_workspace_path_dir` `{ path: string }` → `boolean`

- `add_workspace` `{ path: string, codex_bin?: string }` → `WorkspaceInfo`
  - Validate `path` exists and is a directory, else error `"Workspace path must be a folder."`.
  - Name = basename of `path` (fallback `"Workspace"`).
  - Create and persist workspace entry, then spawn a Codex session and mark `connected: true`.

- `connect_workspace` `{ id: string }` → `{ ok: true }`
  - If already connected: return ok.
  - Else spawn a Codex session for the saved entry.

- `remove_workspace` `{ id: string }` → `{ ok: true }`
  - If the target workspace is a worktree: error `"Use remove_worktree for worktree agents."`.
  - Must also remove any child worktrees.
  - On partial failure removing children: return an error message starting:
    - `"Failed to remove one or more worktrees; parent workspace was not removed."`
    - and include `"\n- <childId>: <error>"` lines.

### Worktrees

- `add_worktree` `{ parentId: string, branch: string }` → `WorkspaceInfo`
  - Parent must exist and be `main`, else error.
  - Create a worktree directory under `<dataDir>/worktrees/<parentId>/...`:
    - sanitize branch → filesystem-safe name (replace non `[a-zA-Z0-9-_.]` with `-`)
    - ensure uniqueness by appending `-2`, `-3`, … up to `-999`.
  - Add worktree via git:
    - If local branch exists: `git worktree add <path> <branch>`
    - Else if remote-tracking branch exists: `git worktree add -b <branch> <path> <remoteRef>`
    - Else: `git worktree add -b <branch> <path>`
  - Persist and spawn session for new entry.

- `remove_worktree` `{ id: string }` → `{ ok: true }`
  - Validate entry is worktree, else `"Not a worktree workspace."`.
  - Run `git worktree remove --force <path>` from parent repo.
  - Then `git worktree prune --expire now`.
  - Kill session, remove from storage.

- `rename_worktree` `{ id: string, branch: string }` → `WorkspaceInfo`
  - Renames the underlying git branch and optionally moves the worktree folder to a new sanitized path.
  - Must persist updated metadata (name/path/worktree.branch).
  - If the worktree session was connected, kill and respawn it best-effort (do not fail the rename if respawn fails).

- `rename_worktree_upstream` `{ id: string, oldBranch: string, newBranch: string }` → `{ ok: true }`
  - Pushes the renamed branch to remote and updates upstream tracking.
  - Behavior:
    - require local `newBranch` exists, else `"Local branch not found."`
    - pick remote:
      - if `oldBranch` has a remote, use it
      - else if `origin` exists, use it
      - else error `"No git remote configured for this worktree."`
    - fail if remote already has `newBranch`: `"Remote branch already exists."`
    - push rules:
      - if old branch had a remote: push new branch and delete old
      - else: `git push <remote> <newBranch>`
    - set upstream: `git branch --set-upstream-to <remote>/<newBranch> <newBranch>`

### Workspace settings

- `update_workspace_settings` `{ id: string, settings: WorkspaceSettings }` → `WorkspaceInfo`
- `update_workspace_codex_bin` `{ id: string, codex_bin?: string }` → `WorkspaceInfo`

### Files

- `list_workspace_files` `{ workspaceId: string }` → `string[]`
  - Walk workspace root, return normalized relative paths using `/` separators.
  - Skip directories: `.git`, `node_modules`, `dist`, `target`, `release-artifacts`.
  - Include hidden files.
  - Cap results at 20000; sort lexicographically.

- `read_workspace_file` `{ workspaceId: string, path: string }` → `{ content: string, truncated: boolean }`
  - Prevent path traversal:
    - resolve/canonicalize root and candidate
    - require candidate starts with root
  - Require regular file, else error.
  - Read up to **400,000 bytes**; if larger set `truncated: true` and return first 400,000 bytes.
  - Content must be valid UTF-8, else error `"File is not valid UTF-8"`.

### App settings

- `get_app_settings` → `AppSettings`
  - Merge feature flags from `CODEX_HOME/config.toml` into:
    - `experimentalCollabEnabled`
    - `experimentalCollaborationModesEnabled`
    - `experimentalSteerEnabled`
    - `experimentalUnifiedExecEnabled`

- `update_app_settings` `{ settings: AppSettings }` → `AppSettings`
  - Best-effort write feature flags to `CODEX_HOME/config.toml` `[features]`.
  - Persist settings to `<dataDir>/settings.json`.

- `get_codex_config_path` → `string`
  - Return resolved `CODEX_HOME/config.toml` path; if `CODEX_HOME` cannot be resolved error `"Unable to resolve CODEX_HOME"`.

### Codex app-server proxies

These methods call into the per-workspace `codex app-server` JSON-RPC protocol over stdio and return its raw JSON response.

- `start_thread` `{ workspaceId }` → `thread/start` with `{ cwd, approvalPolicy:"on-request" }`
- `resume_thread` `{ workspaceId, threadId }` → `thread/resume`
- `list_threads` `{ workspaceId, cursor?, limit? }` → `thread/list`
- `archive_thread` `{ workspaceId, threadId }` → `thread/archive`

- `send_user_message` `{ workspaceId, threadId, text, model?, effort?, accessMode?, images?, collaborationMode? }`
  - Build `input`:
    - if `text.trim()` non-empty: `{type:"text",text}`
    - for `images[]`:
      - if starts with `data:` or `http(s)://`: `{type:"image",url}`
      - else `{type:"localImage",path}`
  - `accessMode` mapping:
    - `"full-access"` → `sandboxPolicy:{type:"dangerFullAccess"}`, `approvalPolicy:"never"`
    - `"read-only"` → `sandboxPolicy:{type:"readOnly"}`, `approvalPolicy:"on-request"`
    - default/`"current"` → `sandboxPolicy:{type:"workspaceWrite",writableRoots:[workspace.path],networkAccess:true}`, `approvalPolicy:"on-request"`
  - Send `turn/start` with `{threadId,input,cwd,approvalPolicy,sandboxPolicy,model,effort,collaborationMode}`

- `turn_interrupt` `{ workspaceId, threadId, turnId }` → `turn/interrupt`
- `start_review` `{ workspaceId, threadId, target, delivery? }` → `review/start`
- `model_list` `{ workspaceId }` → `model/list` with `{}`
- `collaboration_mode_list` `{ workspaceId }` → `collaborationMode/list` with `{}`
- `account_rate_limits` `{ workspaceId }` → `account/rateLimits/read` with `null`
- `skills_list` `{ workspaceId }` → `skills/list` with `{ cwd }`

### Responding to server-initiated requests

- `respond_to_server_request` `{ workspaceId, requestId, result }` → `{ ok: true }`
  - Sends a response back to Codex app-server: `{"id": requestId, "result": result}`.
  - `requestId` may be string or number.

### Remembering approval rules

- `remember_approval_rule` `{ workspaceId, command: string[] }` → `{ ok: true, rulesPath: string }`
  - Resolve the workspace’s `CODEX_HOME` (see §8).
  - Append a `prefix_rule(...)` block to `<CODEX_HOME>/rules/default.rules`, guarded by a `.lock` file with a 2s wait and 30s staleness threshold.
  - Do not duplicate an existing allow rule for the same pattern.

---

## 8) CODEX_HOME Resolution

To match CodexMonitor behavior:

For a workspace entry:

1. If it’s a **worktree** and a parent workspace path is known:
   - if `<parentPath>/.codexmonitor` exists and is a directory → use it.
2. If `<workspacePath>/.codexmonitor` exists → use it.
3. Else default:
   - `process.env.CODEX_HOME` if set and non-empty
   - else `~/.codex` (HOME/USERPROFILE).

This `CODEX_HOME` is used for:

- spawning `codex app-server` with `CODEX_HOME` in env
- locating `config.toml`
- locating `rules/default.rules`

---

## 9) Spawning & Talking to `codex app-server`

### Workspace session responsibilities

Maintain one `WorkspaceSession` per connected workspace:

- Spawn a child process: `${codex_bin || "codex"} app-server`
  - `cwd` = workspace path
  - `env.CODEX_HOME` = resolved per §8
  - Ensure PATH contains common bin folders (optional but recommended for parity).
- Speak JSON messages over stdin/stdout, one line per message.
- Track pending request/response by numeric `id`.

### Initialization handshake (required)

After spawn, perform:

1. Send request `initialize` with:

```json
{
  "clientInfo": {
    "name": "codex_monitor",
    "title": "CodexMonitor",
    "version": "daemon-<version>"
  }
}
```

2. Wait up to 15s for response; on timeout kill process and fail connect.
3. Send notification `initialized` (no params).
4. Emit an app-server-event with:

```json
{ "method": "codex/connected", "params": { "workspaceId": "<workspaceId>" } }
```

### Reading stdout

For each JSON line:

- If it has `id` and also has `result` or `error`: resolve pending request.
- Else if it has `method`: broadcast as `app-server-event` with `params: { workspace_id, message: <raw> }`.
- On parse error: broadcast an app-server-event:

```json
{ "method": "codex/parseError", "params": { "error": "...", "raw": "<line>" } }
```

### Reading stderr

For each non-empty line: broadcast:

```json
{ "method": "codex/stderr", "params": { "message": "<line>" } }
```

---

## 10) Server Event Broadcasting

The daemon broadcasts _all_ app-server events from _all_ workspaces to _all authenticated clients_.

Implementation guidance:

- Keep a global `EventBus` (Node `EventEmitter` or a typed pubsub).
- When a client authenticates, attach listeners and forward events as newline JSON notifications:
  - `"method":"app-server-event"`
  - `"method":"terminal-output"` (optional / only if implemented)
- On disconnect, detach listeners.

Backpressure:

- Use a per-socket write queue.
- If the socket errors while writing, mark client disconnected and drop pending calls.

---

## 11) Persistence

### Files

In `<dataDir>`:

- `workspaces.json` — array of `WorkspaceEntry` objects.
- `settings.json` — `AppSettings` object.

For simplicity and parity:

- Read at startup (missing → defaults).
- Write after each mutation.

Recommended safety:

- Write atomically: write to temp + rename.

---

## 12) CLI Interface (daemon)

Match Rust flags:

- `--listen <host:port>` (default `127.0.0.1:4732`)
- `--data-dir <path>` (default:
  - `$XDG_DATA_HOME/codex-monitor-daemon` if set
  - else `$HOME/.local/share/codex-monitor-daemon`)
- `--token <token>` or `CODEX_MONITOR_DAEMON_TOKEN`
- `--insecure-no-auth` (dev only)
- `-h` / `--help`

If neither token nor `--insecure-no-auth` is provided, exit with:
`"Missing --token (or set CODEX_MONITOR_DAEMON_TOKEN). Use --insecure-no-auth for local dev only."`

---

## 13) Client Spec (TypeScript)

Implement a small client similar to CodexMonitor’s `RemoteBackend`:

### API

```ts
class RemoteBackendClient {
  static connect(opts: {
    host: string;
    token?: string;
  }): Promise<RemoteBackendClient>;
  call(method: string, params: unknown): Promise<unknown>;
  onNotification(
    handler: (msg: { method: string; params: unknown }) => void,
  ): () => void;
  close(): void;
}
```

### Behavior

- On connect:
  - open TCP socket
  - start read loop (line-delimited JSON)
  - if token provided: `await call("auth",{token})`
- `call()`:
  - allocate numeric id
  - store resolver in a `pending` map
  - write `{"id","method","params"}\n`
- Read loop:
  - if message has `id`: resolve/reject pending based on `{result}` / `{error.message}`
  - else if message has `method`: emit notification
- On disconnect:
  - reject all pending with `"remote backend disconnected"` (or equivalent constant)

---

## 14) Compatibility Checklist

To be “drop-in compatible” with CodexMonitor’s remote mode:

- Preserve all daemon method names and param keys.
- Keep response shape exactly `{id,result}` / `{id,error:{message}}`.
- Use line-delimited JSON framing.
- Implement auth gating (unauthorized/invalid token messages).
- Broadcast notifications with method names:
  - `app-server-event`
  - `terminal-output` (optional)
- Ensure `app-server-event.params` uses **snake** `workspace_id`.

---

## 15) Example Session (wire)

```json
{"id":1,"method":"auth","params":{"token":"secret"}}
{"id":2,"method":"list_workspaces","params":{}}
{"id":3,"method":"add_workspace","params":{"path":"/path/to/repo","codex_bin":"codex"}}
{"id":4,"method":"start_thread","params":{"workspaceId":"<id-from-add>"}}
{"id":5,"method":"send_user_message","params":{"workspaceId":"<id>","threadId":"thread_...","text":"Hi","accessMode":"current"}}
```

Notifications you may receive concurrently:

```json
{"method":"app-server-event","params":{"workspace_id":"<id>","message":{"method":"turn/started","params":{...}}}}
```
