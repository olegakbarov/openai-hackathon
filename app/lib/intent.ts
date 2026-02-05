/**
 * Simple keyword-based intent detector — no LLM call.
 *
 * Scans the user query for system-related keywords and returns
 * which data categories are relevant. Used by generate-ui.ts
 * to tag prompt context; system data is always fetched.
 */

export type Category =
  | "overview"
  | "cpu"
  | "memory"
  | "disk"
  | "network"
  | "lowlevel"
  | "hardware"
  | "docker"
  | "processes"
  | "alerts";

export interface IntentResult {
  needsSystemData: boolean;
  categories: Category[];
}

const KEYWORD_MAP: Record<string, Category> = {
  cpu: "cpu",
  processor: "cpu",
  load: "cpu",
  core: "cpu",

  memory: "memory",
  ram: "memory",
  swap: "memory",

  disk: "disk",
  storage: "disk",
  filesystem: "disk",
  "disk space": "disk",

  network: "network",
  wifi: "network",
  ethernet: "network",
  throughput: "network",
  bandwidth: "network",

  "file descriptor": "lowlevel",
  "open files": "lowlevel",
  fd: "lowlevel",
  "io wait": "lowlevel",
  "i/o wait": "lowlevel",
  "time_wait": "lowlevel",
  "time wait": "lowlevel",
  socket: "lowlevel",
  sockets: "lowlevel",
  gateway: "lowlevel",
  "default route": "lowlevel",
  latency: "lowlevel",

  hardware: "hardware",
  gpu: "hardware",
  battery: "hardware",
  display: "hardware",
  usb: "hardware",
  bluetooth: "hardware",
  printer: "hardware",

  docker: "docker",
  container: "docker",

  process: "processes",
  processes: "processes",
  top: "processes",
  pid: "processes",

  alert: "alerts",
  alerts: "alerts",
  warning: "alerts",
  threshold: "alerts",
};

/** Catch-all phrases that map to "overview" */
const OVERVIEW_PHRASES = [
  "how are we doing",
  "status",
  "health",
  "dashboard",
  "overview",
  "system",
  "monitor",
  "metrics",
  "how's my",
  "what's running",
  "summary",
  "uptime",
];

export function detectIntent(query: string): IntentResult {
  const lower = query.toLowerCase();
  const categories = new Set<Category>();

  // Check specific keywords
  for (const [keyword, category] of Object.entries(KEYWORD_MAP)) {
    if (lower.includes(keyword)) {
      categories.add(category);
    }
  }

  // Check overview phrases
  for (const phrase of OVERVIEW_PHRASES) {
    if (lower.includes(phrase)) {
      categories.add("overview");
      break;
    }
  }

  const hasDisk =
    lower.includes("disk") ||
    lower.includes("storage") ||
    lower.includes("filesystem");
  const hasDiskIoSignal =
    /\bi\/o\b/.test(lower) ||
    /\bio\b/.test(lower) ||
    /\biops\b/.test(lower) ||
    /io rate/.test(lower) ||
    /i\/o rate/.test(lower) ||
    /io wait/.test(lower) ||
    /read\/write/.test(lower) ||
    /reads\/writes/.test(lower) ||
    /read per sec/.test(lower) ||
    /write per sec/.test(lower) ||
    /latency/.test(lower);
  if (hasDisk && hasDiskIoSignal) {
    categories.add("lowlevel");
  }

  const needsSystemData = categories.size > 0;
  return { needsSystemData, categories: Array.from(categories) };
}
