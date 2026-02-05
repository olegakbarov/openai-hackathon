import * as fs from "node:fs";
import * as path from "node:path";

type LogLevel = "debug" | "info" | "warn" | "error";

const truthy = new Set(["1", "true", "yes", "on"]);

let verboseOverride: boolean | null = null;
let logFileStream: fs.WriteStream | null = null;
let logFileErrored = false;
let initialized = false;

function isVerboseEnabled(): boolean {
  if (verboseOverride !== null) return verboseOverride;
  const raw = process.env.CODEX_WEB_VERBOSE;
  if (!raw) return false;
  return truthy.has(raw.toLowerCase());
}

function initLogger(): void {
  if (initialized) return;
  initialized = true;

  const filePath =
    process.env.CODEX_WEB_LOG_FILE ??
    path.join(process.cwd(), ".logs", "web-ui.log");

  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    logFileStream = fs.createWriteStream(filePath, { flags: "a" });
  } catch (err) {
    logFileErrored = true;
    console.error(
      "[web-ui][logger] failed to enable log file:",
      err instanceof Error ? err.message : String(err),
    );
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
  initLogger();
  const ts = new Date().toISOString();
  const entry: Record<string, unknown> = {
    ts,
    level,
    scope,
    message,
  };
  if (data) entry.data = data;

  const prefix = `[web-ui][${ts}][${scope}][${level}]`;
  if (data) {
    try {
      console.log(prefix, message, JSON.stringify(data));
    } catch {
      console.log(prefix, message, data);
    }
  } else {
    console.log(prefix, message);
  }

  try {
    writeToFile(JSON.stringify(entry));
  } catch {
    // Ignore JSON serialization issues for logging.
  }
}

export function setVerbose(value: boolean): void {
  verboseOverride = value;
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
