import { useCallback, useEffect, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import type { Spec } from "@json-render/core";
import { Renderer, JSONUIProvider } from "@json-render/react";
import { registry } from "@/lib/registry";
import { generateUI } from "@/lib/generate-ui";
import type { ProgressStep, GenerateUIResult } from "@/lib/generate-ui";
import {
  killProcess,
  openFolder,
  openFile,
  revealPath,
  openUrl,
  setAlertRule,
} from "@/lib/system-actions";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { Shimmer } from "@/components/ai-elements/shimmer";
import {
  PromptInput,
  PromptInputTextarea,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTools,
} from "@/components/ai-elements/prompt-input";
import {
  Terminal,
  TerminalHeader,
  TerminalTitle,
  TerminalContent,
} from "@/components/ai-elements/terminal";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  ActivityIcon,
  RefreshCwIcon,
  CpuIcon,
  MemoryStickIcon,
  HardDriveIcon,
  NetworkIcon,
  ContainerIcon,
  MonitorIcon,
  SearchIcon,
  TrendingUpIcon,
  BellIcon,
  LayoutDashboardIcon,
  PlugIcon,
} from "lucide-react";

export const Route = createFileRoute("/")({
  component: Home,
});

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface HistoryEntry {
  id: string;
  query: string;
  spec: Spec | null;
  rawOutput: string | null;
  steps: ProgressStep[];
  toolsCalled: string[];
  durationMs: number | null;
  error: string | null;
  loading: boolean;
}

// ---------------------------------------------------------------------------
// Tool icon map
// ---------------------------------------------------------------------------

const TOOL_ICONS: Record<string, typeof ActivityIcon> = {
  connect: PlugIcon,
  render: LayoutDashboardIcon,
  "system.overview": MonitorIcon,
  "system.cpu": CpuIcon,
  "system.memory": MemoryStickIcon,
  "system.disk": HardDriveIcon,
  "system.network": NetworkIcon,
  "system.processes": ActivityIcon,
  "system.docker": ContainerIcon,
  "system.hardware": MonitorIcon,
  "system.process.find": SearchIcon,
  "system.process.top": TrendingUpIcon,
  "system.history": TrendingUpIcon,
  "system.trend": TrendingUpIcon,
  "system.alerts.set": BellIcon,
  "system.alerts.list": BellIcon,
  "system.alerts.check": BellIcon,
};

// ---------------------------------------------------------------------------
// Action handlers for json-render
// ---------------------------------------------------------------------------

const actionHandlers: Record<
  string,
  (params: Record<string, unknown>) => unknown
> = {
  submit: (params) => {
    console.log("[action:submit]", params);
  },
  navigate: (params) => {
    if (typeof params.to === "string") {
      window.location.href = params.to;
    }
  },
  dismiss: () => {
    console.log("[action:dismiss]");
  },
  refresh: () => {
    window.location.reload();
  },
  killProcess: async (params) => {
    const pid = Number(params.pid);
    if (!Number.isInteger(pid)) {
      console.warn("[action:killProcess] invalid pid", params);
      return;
    }
    const signal =
      typeof params.signal === "string" ? params.signal : undefined;
    const ok = window.confirm(`Terminate process ${pid}?`);
    if (!ok) return;
    try {
      const result = await killProcess({
        data: { pid, signal },
      });
      console.log("[action:killProcess]", result);
    } catch (err) {
      console.error("[action:killProcess] failed", err);
    }
  },
  openFolder: async (params) => {
    const path = typeof params.path === "string" ? params.path : "";
    if (!path) {
      console.warn("[action:openFolder] missing path", params);
      return;
    }
    try {
      const result = await openFolder({ data: { path } });
      console.log("[action:openFolder]", result);
    } catch (err) {
      console.error("[action:openFolder] failed", err);
    }
  },
  openFile: async (params) => {
    const path = typeof params.path === "string" ? params.path : "";
    if (!path) {
      console.warn("[action:openFile] missing path", params);
      return;
    }
    try {
      const result = await openFile({ data: { path } });
      console.log("[action:openFile]", result);
    } catch (err) {
      console.error("[action:openFile] failed", err);
    }
  },
  revealPath: async (params) => {
    const path = typeof params.path === "string" ? params.path : "";
    if (!path) {
      console.warn("[action:revealPath] missing path", params);
      return;
    }
    try {
      const result = await revealPath({ data: { path } });
      console.log("[action:revealPath]", result);
    } catch (err) {
      console.error("[action:revealPath] failed", err);
    }
  },
  openUrl: async (params) => {
    const url = typeof params.url === "string" ? params.url : "";
    if (!url) {
      console.warn("[action:openUrl] missing url", params);
      return;
    }
    try {
      const result = await openUrl({ data: { url } });
      console.log("[action:openUrl]", result);
    } catch (err) {
      console.error("[action:openUrl] failed", err);
    }
  },
  setAlertRule: async (params) => {
    const metric = typeof params.metric === "string" ? params.metric : "";
    const comparator =
      typeof params.comparator === "string" ? params.comparator : "";
    const threshold = Number(params.threshold);
    if (!metric || !comparator || !Number.isFinite(threshold)) {
      console.warn("[action:setAlertRule] invalid params", params);
      return;
    }
    const label = typeof params.label === "string" ? params.label : undefined;
    try {
      const result = await setAlertRule({
        data: { metric, comparator, threshold, label },
      });
      console.log("[action:setAlertRule]", result);
    } catch (err) {
      console.error("[action:setAlertRule] failed", err);
    }
  },
};

// ---------------------------------------------------------------------------
// Suggestions
// ---------------------------------------------------------------------------

const CAPABILITIES = [
  {
    icon: CpuIcon,
    title: "CPU & Load",
    desc: "Cores, temperature, speed",
    query: "Show detailed CPU information",
  },
  {
    icon: MemoryStickIcon,
    title: "Memory & Swap",
    desc: "Usage, DIMM layout",
    query: "Show memory usage breakdown",
  },
  {
    icon: HardDriveIcon,
    title: "Disk & Storage",
    desc: "Mounts, I/O, free space",
    query: "How much disk space do I have left?",
  },
  {
    icon: NetworkIcon,
    title: "Network",
    desc: "Interfaces, throughput",
    query: "What's the network throughput right now?",
  },
  {
    icon: ActivityIcon,
    title: "Processes",
    desc: "Top by CPU or memory",
    query: "Which processes are using the most CPU?",
  },
  {
    icon: ContainerIcon,
    title: "Docker",
    desc: "Containers, images, stats",
    query: "Are any Docker containers running?",
  },
];

const SUGGESTIONS = [
  "Show me a system overview",
  "Which processes are using the most CPU?",
  "How much disk space do I have left?",
  "Show memory usage breakdown",
];

const LOW_LEVEL_ASKS = [
  "Are we close to file descriptor limits?",
  "Is disk slowdown due to I/O wait or throughput?",
  "Show disk I/O wait times and percentages.",
  "Do we have a TIME_WAIT socket storm?",
  "What's the default network interface and gateway?",
  "What's our current network latency to 1.1.1.1?",
  "Show filesystem read/write rates right now.",
];

// ---------------------------------------------------------------------------
// Optimistic steps shown while loading
// ---------------------------------------------------------------------------

const OPTIMISTIC_STEPS: ProgressStep[] = [
  { label: "Connecting to Codex", status: "active", toolName: "connect" },
  { label: "Fetching system data", status: "pending" },
  { label: "Building dashboard", status: "pending", toolName: "render" },
];

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

function Home() {
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);

  // Auto-select latest entry when it gets a spec or finishes loading
  const latestEntry = history.length > 0 ? history[history.length - 1] : null;
  useEffect(() => {
    if (latestEntry && (latestEntry.spec || latestEntry.loading || latestEntry.error)) {
      setSelectedId(latestEntry.id);
    }
  }, [latestEntry?.id, latestEntry?.spec, latestEntry?.loading, latestEntry?.error]);

  // Scroll chat to bottom on new messages
  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [history]);

  // The entry currently displayed in the content area
  const activeEntry = history.find((e) => e.id === selectedId) ?? null;

  const generate = useCallback(
    async (query: string) => {
      const trimmed = query.trim();
      if (!trimmed || loading) return;

      const id = crypto.randomUUID();

      setHistory((prev) => [
        ...prev,
        {
          id,
          query: trimmed,
          spec: null,
          rawOutput: null,
          steps: OPTIMISTIC_STEPS,
          toolsCalled: [],
          durationMs: null,
          error: null,
          loading: true,
        },
      ]);
      setLoading(true);

      // Simulate step progression while waiting for server response
      const advanceStep = (stepIndex: number) => {
        setHistory((prev) =>
          prev.map((e) => {
            if (e.id !== id || !e.loading) return e;
            return {
              ...e,
              steps: OPTIMISTIC_STEPS.map((s, i) => ({
                ...s,
                status:
                  i < stepIndex
                    ? ("complete" as const)
                    : i === stepIndex
                      ? ("active" as const)
                      : ("pending" as const),
              })),
            };
          }),
        );
      };
      const t1 = setTimeout(() => advanceStep(1), 2000);
      const t2 = setTimeout(() => advanceStep(2), 6000);

      try {
        const result = (await generateUI({
          data: { query: trimmed },
        })) as GenerateUIResult;
        clearTimeout(t1);
        clearTimeout(t2);
        const spec = result.specJson
          ? (JSON.parse(result.specJson) as Spec)
          : null;
        setHistory((prev) =>
          prev.map((e) =>
            e.id === id
              ? {
                  ...e,
                  spec,
                  rawOutput: result.rawOutput,
                  steps: result.steps,
                  toolsCalled: result.toolsCalled,
                  durationMs: result.durationMs,
                  error: result.error,
                  loading: false,
                }
              : e,
          ),
        );
      } catch (err) {
        clearTimeout(t1);
        clearTimeout(t2);
        const message = err instanceof Error ? err.message : String(err);
        setHistory((prev) =>
          prev.map((e) =>
            e.id === id ? { ...e, error: message, loading: false } : e,
          ),
        );
      } finally {
        setLoading(false);
      }
    },
    [loading],
  );

  const handleSubmit = useCallback(
    (msg: { text: string }) => {
      generate(msg.text);
    },
    [generate],
  );

  const handleSuggestion = useCallback(
    (suggestion: string) => {
      generate(suggestion);
    },
    [generate],
  );

  const removeEntry = useCallback((id: string) => {
    setHistory((prev) => prev.filter((e) => e.id !== id));
  }, []);

  const hasHistory = history.length > 0;

  return (
    <TooltipProvider>
      <JSONUIProvider
        registry={registry}
        initialData={{}}
        actionHandlers={actionHandlers}
      >
        <div className="flex h-screen bg-background">
          {/* ─── Content Area (3/4) ─── */}
          <div className="flex flex-1 flex-col overflow-hidden">
            <div className="flex-1 overflow-auto p-6">
              {/* Empty state — no entry selected */}
              {!activeEntry && (
                <div className="flex h-full flex-col items-center justify-center">
                  <div className="flex size-16 items-center justify-center rounded-full bg-muted">
                    <ActivityIcon className="size-6 text-muted-foreground" />
                  </div>
                  <div className="mt-3 space-y-1 text-center">
                    <h2 className="text-lg font-semibold">System Monitor</h2>
                    <p className="max-w-md text-xs text-muted-foreground">
                      Live system metrics as visual dashboards — powered by MCP
                      tools
                    </p>
                  </div>
                  <div className="mt-6 grid max-w-lg grid-cols-2 gap-2">
                    {CAPABILITIES.map((cap) => (
                      <button
                        key={cap.title}
                        onClick={() => generate(cap.query)}
                        className="flex items-start gap-3 rounded-lg border bg-card p-3 text-left transition-colors hover:bg-accent"
                      >
                        <cap.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                        <div>
                          <p className="text-sm font-medium">{cap.title}</p>
                          <p className="text-xs text-muted-foreground">
                            {cap.desc}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                  <div className="mt-6 flex max-w-2xl flex-col items-center gap-2 text-center">
                    <span className="text-xs font-medium text-muted-foreground">
                      Low-level quick asks
                    </span>
                    <div className="flex flex-wrap justify-center gap-2">
                      {LOW_LEVEL_ASKS.map((ask) => (
                        <button
                          key={ask}
                          onClick={() => generate(ask)}
                          className="rounded-full border bg-background px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        >
                          {ask}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              {/* Loading state in content area */}
              {activeEntry?.loading && (
                <div className="flex h-full flex-col items-center justify-center gap-4">
                  <div className="flex size-20 items-center justify-center rounded-full bg-muted/60 ring-1 ring-primary/20 shadow-sm">
                    <Spinner className="size-10 text-primary motion-reduce:animate-none" />
                  </div>
                  <div className="flex flex-col items-center gap-1">
                    <Shimmer className="text-base font-semibold" duration={1.5}>
                      Building dashboard...
                    </Shimmer>
                    <span className="text-xs text-muted-foreground">
                      Fetching metrics and composing widgets
                    </span>
                  </div>
                </div>
              )}

              {/* Error state in content area */}
              {activeEntry?.error && !activeEntry.loading && !activeEntry.spec && (
                <div className="flex h-full flex-col items-center justify-center gap-4">
                  <Terminal output={activeEntry.error} className="max-w-xl">
                    <TerminalHeader>
                      <TerminalTitle>Error</TerminalTitle>
                    </TerminalHeader>
                    <TerminalContent />
                  </Terminal>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      removeEntry(activeEntry.id);
                      generate(activeEntry.query);
                    }}
                  >
                    <RefreshCwIcon className="mr-2 size-3" />
                    Retry
                  </Button>
                </div>
              )}

              {/* Rendered dashboard */}
              {activeEntry?.spec && (
                <div className="space-y-4">
                  <Renderer spec={activeEntry.spec} registry={registry} />
                </div>
              )}
            </div>
          </div>

          {/* ─── Chat Sidebar (1/4) ─── */}
          <div className="flex w-80 flex-col border-l bg-background">
            {/* Chat history */}
            <div className="flex-1 overflow-auto px-3 py-4">
              {history.length === 0 && (
                <div className="flex h-full items-center justify-center">
                  <p className="text-xs text-muted-foreground">
                    Ask a question to get started
                  </p>
                </div>
              )}

              <div className="space-y-3">
                {history.map((entry) => (
                  <div key={entry.id} className="space-y-2">
                    {/* User query */}
                    <div
                      className={cn(
                        "cursor-pointer rounded-lg px-3 py-2 text-sm transition-colors",
                        entry.id === selectedId
                          ? "bg-accent"
                          : "hover:bg-accent/50",
                      )}
                      onClick={() => !entry.loading && setSelectedId(entry.id)}
                    >
                      <p className="font-medium">{entry.query}</p>
                      {entry.durationMs != null && (
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {(entry.durationMs / 1000).toFixed(1)}s
                        </p>
                      )}
                    </div>

                    {/* Progress steps (inline, always visible for active entry) */}
                    {(entry.loading || (entry.id === selectedId && entry.steps.length > 0)) && (
                      <div className="space-y-1 px-3">
                        {entry.steps.map((step, i) => {
                          const Icon =
                            TOOL_ICONS[step.toolName ?? ""] ?? ActivityIcon;
                          return (
                            <div
                              key={`${entry.id}-step-${i}`}
                              className="flex items-center gap-2 text-xs"
                            >
                              {step.status === "active" ? (
                                <Icon className="size-3 animate-pulse text-foreground" />
                              ) : step.status === "complete" ? (
                                <Icon className="size-3 text-muted-foreground" />
                              ) : (
                                <Icon className="size-3 text-muted-foreground/40" />
                              )}
                              <span
                                className={cn(
                                  step.status === "active"
                                    ? "text-foreground"
                                    : step.status === "complete"
                                      ? "text-muted-foreground"
                                      : "text-muted-foreground/40",
                                )}
                              >
                                {step.label}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}

                    {/* Error badge */}
                    {entry.error && !entry.loading && (
                      <p className="px-3 text-xs text-destructive">
                        Error: {entry.error.slice(0, 80)}
                        {entry.error.length > 80 ? "..." : ""}
                      </p>
                    )}
                  </div>
                ))}
                <div ref={chatEndRef} />
              </div>
            </div>

            {/* Input area */}
            <div className="shrink-0 border-t px-3 py-3">
              {hasHistory && !loading && (
                <div className="mb-2 flex flex-wrap gap-1">
                  {SUGGESTIONS.slice(0, 3).map((s) => (
                    <button
                      key={s}
                      onClick={() => handleSuggestion(s)}
                      className="rounded-full border px-2 py-0.5 text-[10px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      {s}
                    </button>
                  ))}
                </div>
              )}
              <PromptInput
                onSubmit={handleSubmit}
                className="rounded-lg shadow-sm"
              >
                <PromptInputTextarea
                  placeholder="Ask about your system..."
                  disabled={loading}
                />
                <PromptInputFooter>
                  <PromptInputTools>
                    <span className="text-[10px] text-muted-foreground">
                      Enter to send
                    </span>
                  </PromptInputTools>
                  <PromptInputSubmit
                    disabled={loading}
                    status={loading ? "submitted" : ("ready" as any)}
                  />
                </PromptInputFooter>
              </PromptInput>
            </div>
          </div>
        </div>
      </JSONUIProvider>
    </TooltipProvider>
  );
}
