// ── Wire protocol types (must match Rust daemon exactly) ──

export type WorkspaceKind = "main" | "worktree";

export type WorkspaceSettings = {
  sidebarCollapsed: boolean;
  sortOrder?: number | null;
  groupId?: string | null;
  gitRoot?: string | null;
};

export type WorktreeInfo = {
  branch: string;
};

export type WorkspaceInfo = {
  id: string;
  name: string;
  path: string;
  connected: boolean;
  codex_bin?: string | null;
  kind?: WorkspaceKind;
  parentId?: string | null;
  worktree?: WorktreeInfo | null;
  settings: WorkspaceSettings;
};

/** Internal storage type — extends wire shape with fields not sent over the wire. */
export type WorkspaceEntry = WorkspaceInfo;

export type AppSettings = {
  codexBin: string | null;
  backendMode: "local" | "remote";
  remoteBackendHost: string;
  remoteBackendToken: string | null;
  defaultAccessMode: "read-only" | "current" | "full-access";
  experimentalCollabEnabled: boolean;
  experimentalCollaborationModesEnabled: boolean;
  experimentalSteerEnabled: boolean;
  experimentalUnifiedExecEnabled: boolean;
};

export const DEFAULT_APP_SETTINGS: AppSettings = {
  codexBin: null,
  backendMode: "local",
  remoteBackendHost: "127.0.0.1:4732",
  remoteBackendToken: null,
  defaultAccessMode: "current",
  experimentalCollabEnabled: false,
  experimentalCollaborationModesEnabled: false,
  experimentalSteerEnabled: false,
  experimentalUnifiedExecEnabled: false,
};

export type AppServerEvent = {
  workspace_id: string;
  message: Record<string, unknown>;
};

// ── RPC protocol types ──

export type RpcRequest = {
  id: number;
  method: string;
  params: unknown;
};

export type RpcResponse =
  | { id: number; result: unknown }
  | { id: number; error: { message: string } };

export type RpcNotification = {
  method: string;
  params: unknown;
};

// ── Handler types ──

export type HandlerContext = {
  workspaceManager: IWorkspaceManager;
  sessionManager: ISessionManager;
  persistence: IPersistence;
  dataDir: string;
};

export type Handler = (params: unknown, ctx: HandlerContext) => Promise<unknown>;

// ── Interfaces (avoid circular imports — handlers import these, not concrete classes) ──

export interface IWorkspaceManager {
  load(): Promise<void>;
  list(): WorkspaceInfo[];
  get(id: string): WorkspaceEntry | undefined;
  add(path: string, codexBin?: string): Promise<WorkspaceInfo>;
  remove(id: string): Promise<void>;
  updateSettings(id: string, settings: Partial<WorkspaceSettings>): Promise<WorkspaceInfo>;
  updateCodexBin(id: string, codexBin?: string): Promise<WorkspaceInfo>;
  addWorktree(parentId: string, branch: string): Promise<WorkspaceInfo>;
  removeWorktree(id: string): Promise<void>;
  renameWorktree(id: string, branch: string): Promise<WorkspaceInfo>;
  renameWorktreeUpstream(id: string, oldBranch: string, newBranch: string): Promise<void>;
  setConnected(id: string, connected: boolean): void;
}

export interface ISessionManager {
  spawn(workspace: WorkspaceEntry): Promise<IWorkspaceSession>;
  kill(workspaceId: string): Promise<void>;
  killAll(): Promise<void>;
  get(workspaceId: string): IWorkspaceSession | undefined;
}

export interface IWorkspaceSession {
  call(method: string, params: unknown): Promise<unknown>;
  respond(requestId: string | number, result: unknown): void;
  kill(): void;
  readonly alive: boolean;
  readonly workspaceId: string;
}

export interface IPersistence {
  readJSON<T>(filename: string, fallback: T): Promise<T>;
  writeJSON(filename: string, data: unknown): Promise<void>;
}

export interface IEventBus {
  subscribe(handler: (event: AppServerEvent) => void): () => void;
  emit(event: AppServerEvent): void;
}
