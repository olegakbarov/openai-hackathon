#!/usr/bin/env node

import * as fs from "node:fs";
import { Persistence } from "./persistence.js";
import { EventBus } from "./event-bus.js";
import { Router } from "./router.js";
import { DaemonServer } from "./server.js";
import { defaultDataDir, parseListenAddr } from "./util.js";
import * as path from "node:path";
import { logDebug, logError, logInfo, setLogFile, setVerbose } from "./logger.js";

// Handler registrations
import { registerHealthHandlers } from "./handlers/health.js";
import { registerWorkspaceHandlers } from "./handlers/workspaces.js";
import { registerWorktreeHandlers } from "./handlers/worktrees.js";
import { registerFileHandlers } from "./handlers/files.js";
import { registerSettingsHandlers } from "./handlers/settings.js";
import { registerProxyHandlers } from "./handlers/proxy.js";
import { registerApprovalHandlers } from "./handlers/approval.js";

// Interfaces for lazy imports (workspace-manager and session-manager
// are concrete classes imported dynamically so they don't need to exist
// at type-check time for the handler files).
import type { IWorkspaceManager, ISessionManager } from "./types.js";

// ── CLI argument parsing ──

function printHelp(): void {
  const help = `
codex-monitor-daemon — TCP JSON-RPC server for CodexMonitor

Usage:
  codex-monitor-daemon [OPTIONS]

Options:
  --listen <host:port>   Listen address (default: 127.0.0.1:4732)
  --data-dir <path>      Data directory for persistence
  --token <token>        Auth token (or set CODEX_MONITOR_DAEMON_TOKEN)
  --insecure-no-auth     Disable auth (dev only)
  --verbose              Enable verbose logging (or set CODEX_MONITOR_DAEMON_VERBOSE=1)
  --log-file <path>      Write logs to file (default: <data-dir>/daemon.log)
  -h, --help             Show this help message
`.trim();
  console.log(help);
}

interface CliArgs {
  listen: string;
  dataDir: string;
  token: string | null;
  insecureNoAuth: boolean;
  verbose: boolean | null;
  logFile: string | null;
}

function parseArgs(): CliArgs {
  const args = process.argv.slice(2);

  let listen = "127.0.0.1:4732";
  let dataDir = "";
  let token: string | null = null;
  let insecureNoAuth = false;
  let verbose: boolean | null = null;
  let logFile: string | null = null;

  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    switch (arg) {
      case "--listen":
        listen = args[++i] ?? listen;
        break;
      case "--data-dir":
        dataDir = args[++i] ?? "";
        break;
      case "--token":
        token = args[++i] ?? null;
        break;
      case "--insecure-no-auth":
        insecureNoAuth = true;
        break;
      case "--verbose":
        verbose = true;
        break;
      case "--log-file":
        logFile = args[++i] ?? null;
        break;
      case "-h":
      case "--help":
        printHelp();
        process.exit(0);
        break;
      default:
        console.error(`Unknown argument: ${arg}`);
        printHelp();
        process.exit(1);
    }
  }

  // Resolve token from env if not provided via CLI
  if (!token) {
    const envToken = process.env.CODEX_MONITOR_DAEMON_TOKEN;
    if (envToken) {
      token = envToken;
    }
  }

  // Resolve data directory
  if (!dataDir) {
    dataDir = defaultDataDir();
  }

  return { listen, dataDir, token, insecureNoAuth, verbose, logFile };
}

// ── Main ──

async function main(): Promise<void> {
  const cli = parseArgs();
  if (cli.verbose !== null) {
    setVerbose(cli.verbose);
  }
  const envLogFile = process.env.CODEX_MONITOR_DAEMON_LOG_FILE ?? null;
  const defaultLogFile = path.join(process.cwd(), ".logs", "daemon.log");
  const effectiveLogFile =
    cli.logFile ?? envLogFile ?? defaultLogFile;
  if (effectiveLogFile) {
    setLogFile(effectiveLogFile);
  }
  logInfo("startup", "parsed cli args", {
    listen: cli.listen,
    dataDir: cli.dataDir,
    insecureNoAuth: cli.insecureNoAuth,
    hasToken: Boolean(cli.token),
    verbose: cli.verbose ?? false,
    logFile: effectiveLogFile,
  });

  // Validate: require token OR --insecure-no-auth
  if (!cli.token && !cli.insecureNoAuth) {
    logError("startup", "missing auth token", {
      hasToken: false,
      insecureNoAuth: cli.insecureNoAuth,
    });
    console.error(
      "Missing --token (or set CODEX_MONITOR_DAEMON_TOKEN). Use --insecure-no-auth for local dev only.",
    );
    process.exit(1);
  }

  const effectiveToken = cli.insecureNoAuth ? null : cli.token;
  const { host, port } = parseListenAddr(cli.listen);

  // 1. Ensure dataDir exists
  fs.mkdirSync(cli.dataDir, { recursive: true });

  // 2. Create Persistence
  const persistence = new Persistence(cli.dataDir);

  // 3. Create WorkspaceManager → load()
  const { WorkspaceManager } = await import("./workspace-manager.js");
  const workspaceManager: IWorkspaceManager = new WorkspaceManager(
    persistence,
    cli.dataDir,
  );
  await workspaceManager.load();

  // 4. Create EventBus
  const eventBus = new EventBus();

  // 5. Create SessionManager
  const { SessionManagerImpl } = await import("./session-manager.js");
  const sessionManager: ISessionManager = new SessionManagerImpl(eventBus);

  // 6. Create Router → register ALL handlers
  const router = new Router();
  registerHealthHandlers(router);
  registerWorkspaceHandlers(router);
  registerWorktreeHandlers(router);
  registerFileHandlers(router);
  registerSettingsHandlers(router);
  registerProxyHandlers(router);
  registerApprovalHandlers(router);

  // 7. Create DaemonServer → listen()
  const server = new DaemonServer({
    host,
    port,
    token: effectiveToken,
    router,
    eventBus,
    workspaceManager,
    sessionManager,
    persistence,
    dataDir: cli.dataDir,
  });

  await server.listen();

  // 8. Log listening address
  logInfo("startup", "daemon listening", { host, port });
  console.log(`codex-monitor-daemon listening on ${host}:${port}`);

  // 9. Handle SIGINT/SIGTERM → graceful shutdown
  const shutdown = async (): Promise<void> => {
    logInfo("shutdown", "shutting down");
    console.log("\nShutting down...");
    try {
      await server.close();
    } catch {
      // best effort
    }
    try {
      await sessionManager.killAll();
    } catch {
      // best effort
    }
    process.exit(0);
  };

  process.on("SIGINT", () => {
    void shutdown();
  });
  process.on("SIGTERM", () => {
    void shutdown();
  });
}

main().catch((err) => {
  logError("fatal", "unhandled error", {
    message: err instanceof Error ? err.message : String(err),
  });
  console.error("Fatal error:", err);
  process.exit(1);
});
