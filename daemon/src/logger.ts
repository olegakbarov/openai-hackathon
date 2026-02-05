let verboseOverride: boolean | null = null;

const truthy = new Set(["1", "true", "yes", "on"]);

function isVerboseEnabled(): boolean {
  if (verboseOverride !== null) return verboseOverride;
  const raw = process.env.CODEX_MONITOR_DAEMON_VERBOSE;
  if (!raw) return false;
  return truthy.has(raw.toLowerCase());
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
  const prefix = `[daemon][${new Date().toISOString()}][${scope}]`;
  if (data) {
    try {
      console.log(prefix, message, JSON.stringify(data));
    } catch {
      console.log(prefix, message, data);
    }
    return;
  }
  console.log(prefix, message);
}
