import * as fs from "node:fs";
import * as path from "node:path";

type LogLevel = "debug" | "info" | "warn" | "error";

let verboseOverride: boolean | null = null;
let logFileStream: fs.WriteStream | null = null;
let logFilePath: string | null = null;
let logFileErrored = false;

const truthy = new Set(["1", "true", "yes", "on"]);

function isVerboseEnabled(): boolean {
  if (verboseOverride !== null) return verboseOverride;
  const raw = process.env.CODEX_MONITOR_DAEMON_VERBOSE;
  if (!raw) return false;
  return truthy.has(raw.toLowerCase());
}

function toJsonLine(entry: Record<string, unknown>): string {
  try {
    return JSON.stringify(entry);
  } catch {
    return JSON.stringify({
      ts: new Date().toISOString(),
      level: "error",
      scope: "logger",
      message: "failed to serialize log entry",
    });
  }
}

function writeToFile(line: string): void {
  if (!logFileStream || logFileErrored) return;
  try {
    logFileStream.write(line + "\n");
  } catch {
    logFileErrored = true;
  }
}

function log(
  level: LogLevel,
  scope: string,
  message: string,
  data?: Record<string, unknown>,
): void {
  const ts = new Date().toISOString();
  const entry: Record<string, unknown> = {
    ts,
    level,
    scope,
    message,
  };
  if (data) entry.data = data;

  const prefix = `[daemon][${ts}][${scope}][${level}]`;
  if (data) {
    try {
      console.log(prefix, message, JSON.stringify(data));
    } catch {
      console.log(prefix, message, data);
    }
  } else {
    console.log(prefix, message);
  }

  writeToFile(toJsonLine(entry));
}

export function setVerbose(value: boolean): void {
  verboseOverride = value;
}

export function setLogFile(filePath: string): void {
  if (!filePath) return;
  if (logFilePath === filePath && logFileStream) return;

  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    logFileStream = fs.createWriteStream(filePath, { flags: "a" });
    logFilePath = filePath;
    logFileErrored = false;
    log("info", "logger", "log file enabled", { path: filePath });
  } catch (err) {
    logFileErrored = true;
    console.error(
      "[daemon][logger] failed to enable log file:",
      err instanceof Error ? err.message : String(err),
    );
  }
}

export function logDebug(
  scope: string,
  message: string,
  data?: Record<string, unknown>,
): void {
  if (!isVerboseEnabled()) return;
  log("debug", scope, message, data);
}

export function logInfo(
  scope: string,
  message: string,
  data?: Record<string, unknown>,
): void {
  log("info", scope, message, data);
}

export function logWarn(
  scope: string,
  message: string,
  data?: Record<string, unknown>,
): void {
  log("warn", scope, message, data);
}

export function logError(
  scope: string,
  message: string,
  data?: Record<string, unknown>,
): void {
  log("error", scope, message, data);
}
