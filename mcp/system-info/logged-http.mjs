import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, "..", "..");
const logDir = path.join(repoRoot, ".logs");
const logFile =
  process.env.MCP_LOG_FILE ?? path.join(logDir, "mcp-system-info.log");

fs.mkdirSync(logDir, { recursive: true });
const stream = fs.createWriteStream(logFile, { flags: "a" });

const original = {
  log: console.log.bind(console),
  info: console.info.bind(console),
  warn: console.warn.bind(console),
  error: console.error.bind(console),
  debug: console.debug ? console.debug.bind(console) : console.log.bind(console),
};

function formatArg(arg) {
  if (typeof arg === "string") return arg;
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

function write(level, args) {
  const ts = new Date().toISOString();
  const message = args.map(formatArg).join(" ");
  const line = JSON.stringify({ ts, level, message });
  try {
    stream.write(line + "\n");
  } catch {
    // Ignore logging failures to avoid crashing the server.
  }
}

console.log = (...args) => {
  original.log(...args);
  write("info", args);
};
console.info = (...args) => {
  original.info(...args);
  write("info", args);
};
console.warn = (...args) => {
  original.warn(...args);
  write("warn", args);
};
console.error = (...args) => {
  original.error(...args);
  write("error", args);
};
console.debug = (...args) => {
  original.debug(...args);
  write("debug", args);
};

process.on("uncaughtException", (err) => {
  write("error", ["uncaughtException", err?.stack ?? err?.message ?? err]);
});

process.on("unhandledRejection", (reason) => {
  write("error", ["unhandledRejection", reason]);
});

await import("./dist/http.js");
