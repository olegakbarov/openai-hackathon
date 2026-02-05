import { useCallback, useMemo, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import type { Spec } from "@json-render/core";
import {
  Renderer,
  DataProvider,
  ActionProvider,
} from "@json-render/react";
import { registry } from "@/lib/registry";
import { generateUI } from "@/lib/generate-ui";
import type { ProgressStep, GenerateUIResult } from "@/lib/generate-ui";
import { Button } from "@/components/ui/button";
import {
  Artifact,
  ArtifactHeader,
  ArtifactTitle,
  ArtifactActions,
  ArtifactAction,
  ArtifactContent,
} from "@/components/ai-elements/artifact";
import { Shimmer } from "@/components/ai-elements/shimmer";
import { Suggestions, Suggestion } from "@/components/ai-elements/suggestion";
import {
  PromptInput,
  PromptInputTextarea,
  PromptInputFooter,
  PromptInputSubmit,
  PromptInputTools,
} from "@/components/ai-elements/prompt-input";
// import { SpeechInput } from "@/components/ai-elements/speech-input"; // BISECT: Web Speech API
import {
  Conversation,
  ConversationContent,
  ConversationScrollButton,
  ConversationEmptyState,
  ConversationDownload,
} from "@/components/ai-elements/conversation";
import type { ConversationMessage } from "@/components/ai-elements/conversation";
import {
  Message,
  MessageContent,
  MessageToolbar,
  MessageActions,
  MessageAction,
} from "@/components/ai-elements/message";
import {
  ChainOfThought,
  ChainOfThoughtHeader,
  ChainOfThoughtContent,
  ChainOfThoughtStep,
} from "@/components/ai-elements/chain-of-thought";
import {
  Terminal,
  TerminalHeader,
  TerminalTitle,
  TerminalContent,
} from "@/components/ai-elements/terminal";
import { CodeBlock } from "@/components/ai-elements/code-block";
import {
  Task,
  TaskTrigger,
  TaskContent,
  TaskItem,
  TaskItemFile,
} from "@/components/ai-elements/task";
import { Checkpoint, CheckpointIcon } from "@/components/ai-elements/checkpoint";
import {
  Snippet,
  SnippetInput,
  SnippetCopyButton,
} from "@/components/ai-elements/snippet";
import {
  OpenIn,
  OpenInTrigger,
  OpenInContent,
  OpenInLabel,
  OpenInSeparator,
  OpenInChatGPT,
  OpenInClaude,
  OpenInv0,
  OpenInCursor,
} from "@/components/ai-elements/open-in-chat";
// import { Persona } from "@/components/ai-elements/persona"; // BISECT: heavy WebGL2 dep
import {
  Agent,
  AgentHeader,
  AgentContent,
  AgentInstructions,
} from "@/components/ai-elements/agent";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  CopyIcon,
  CheckIcon,
  Trash2Icon,
  ActivityIcon,
  ExternalLinkIcon,
  RefreshCwIcon,
  ClipboardIcon,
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
};

// ---------------------------------------------------------------------------
// Suggestions
// ---------------------------------------------------------------------------

const CAPABILITIES = [
  { icon: CpuIcon, title: "CPU & Load", desc: "Cores, temperature, speed", query: "Show detailed CPU information" },
  { icon: MemoryStickIcon, title: "Memory & Swap", desc: "Usage, DIMM layout", query: "Show memory usage breakdown" },
  { icon: HardDriveIcon, title: "Disk & Storage", desc: "Mounts, I/O, free space", query: "How much disk space do I have left?" },
  { icon: NetworkIcon, title: "Network", desc: "Interfaces, throughput", query: "What's the network throughput right now?" },
  { icon: ActivityIcon, title: "Processes", desc: "Top by CPU or memory", query: "Which processes are using the most CPU?" },
  { icon: ContainerIcon, title: "Docker", desc: "Containers, images, stats", query: "Are any Docker containers running?" },
];

const SUGGESTIONS = [
  "Show me a system overview",
  "Which processes are using the most CPU?",
  "How much disk space do I have left?",
  "Show memory usage breakdown",
];

// ---------------------------------------------------------------------------
// CopyButton
// ---------------------------------------------------------------------------

function CopyButton({ spec }: { spec: Spec }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = useCallback(() => {
    navigator.clipboard.writeText(JSON.stringify(spec, null, 2));
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }, [spec]);

  return (
    <ArtifactAction
      tooltip={copied ? "Copied!" : "Copy JSON spec"}
      icon={copied ? CheckIcon : CopyIcon}
      onClick={handleCopy}
    />
  );
}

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
  const [personaState, setPersonaState] = useState<
    "idle" | "thinking" | "speaking"
  >("idle");

  // Derive conversation messages for download
  const conversationMessages = useMemo<ConversationMessage[]>(() => {
    const msgs: ConversationMessage[] = [];
    for (const entry of history) {
      msgs.push({ role: "user", content: entry.query });
      if (entry.error) {
        msgs.push({ role: "assistant", content: `Error: ${entry.error}` });
      } else if (entry.spec) {
        msgs.push({
          role: "assistant",
          content: `[Dashboard with ${Object.keys(entry.spec.elements ?? {}).length} components]\n\n${entry.rawOutput ?? ""}`,
        });
      } else if (entry.loading) {
        msgs.push({ role: "assistant", content: "Loading..." });
      }
    }
    return msgs;
  }, [history]);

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
      setPersonaState("thinking");

      try {
        const result = await generateUI({ data: { query: trimmed } }) as GenerateUIResult;
        const spec = result.specJson ? (JSON.parse(result.specJson) as Spec) : null;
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
              : e
          )
        );
        setPersonaState("speaking");
        setTimeout(() => setPersonaState("idle"), 2000);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setHistory((prev) =>
          prev.map((e) =>
            e.id === id ? { ...e, error: message, loading: false } : e
          )
        );
        setPersonaState("idle");
      } finally {
        setLoading(false);
      }
    },
    [loading]
  );

  const handleSubmit = useCallback(
    (msg: { text: string }) => {
      generate(msg.text);
    },
    [generate]
  );

  const handleSuggestion = useCallback(
    (suggestion: string) => {
      generate(suggestion);
    },
    [generate]
  );

  const removeEntry = useCallback((id: string) => {
    setHistory((prev) => prev.filter((e) => e.id !== id));
  }, []);

  const copyResponse = useCallback((entry: HistoryEntry) => {
    const text = entry.rawOutput ?? JSON.stringify(entry.spec, null, 2) ?? "";
    navigator.clipboard.writeText(text);
  }, []);

  const hasHistory = history.length > 0;

  return (
    <TooltipProvider>
      <DataProvider initialData={{}}>
        <ActionProvider handlers={actionHandlers}>
          <div className="flex h-screen flex-col bg-background">
            {/* ─── Header ─── */}
            <header className="flex shrink-0 items-center justify-between border-b px-6 py-3">
              <div className="flex items-center gap-3">
                <div className="flex size-8 items-center justify-center rounded-lg bg-primary">
                  <ActivityIcon className="size-4 text-primary-foreground" />
                </div>
                <div>
                  <h1 className="text-sm font-semibold leading-none">
                    System Monitor
                  </h1>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Ask about your system's health and performance
                  </p>
                </div>
              </div>
            </header>

            {/* ─── Conversation ─── */}
            <Conversation className="flex-1">
              <ConversationContent className="mx-auto max-w-3xl px-4 py-6">
                {/* Empty State */}
                {!hasHistory && !loading && (
                  <ConversationEmptyState className="h-auto justify-start py-8">
                    {/* Hero */}
                    {/* BISECT: Persona (WebGL2) removed */}
                    <div className="flex size-16 items-center justify-center rounded-full bg-muted">
                      <ActivityIcon className="size-6 text-muted-foreground" />
                    </div>
                    <div className="mt-3 space-y-1 text-center">
                      <h2 className="text-lg font-semibold">System Monitor</h2>
                      <p className="max-w-md text-xs text-muted-foreground">
                        Live system metrics as visual dashboards — powered by MCP tools
                      </p>
                    </div>

                    {/* Capabilities Grid */}
                    <div className="mt-4 grid w-full max-w-lg grid-cols-2 gap-2">
                      {CAPABILITIES.map((cap) => (
                        <button
                          key={cap.title}
                          onClick={() => generate(cap.query)}
                          className="flex items-start gap-3 rounded-lg border bg-card p-3 text-left transition-colors hover:bg-accent"
                        >
                          <cap.icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                          <div>
                            <p className="text-sm font-medium">{cap.title}</p>
                            <p className="text-xs text-muted-foreground">{cap.desc}</p>
                          </div>
                        </button>
                      ))}
                    </div>

                    {/* Agent Identity Card */}
                    <Agent className="mt-4 max-w-md">
                      <AgentHeader name="System Monitor" />
                      <AgentContent>
                        <AgentInstructions>
                          I fetch live metrics from your machine via MCP tools and present them as interactive dashboards.
                        </AgentInstructions>
                      </AgentContent>
                    </Agent>

                    {/* Quick Suggestions */}
                    <Suggestions className="mt-4 max-w-lg flex-wrap justify-center gap-2">
                      {SUGGESTIONS.map((s) => (
                        <Suggestion
                          key={s}
                          suggestion={s}
                          onClick={handleSuggestion}
                        />
                      ))}
                    </Suggestions>

                    {/* Copyable command snippet */}
                    <div className="mt-3 w-full max-w-xs">
                      <Snippet code="system.overview">
                        <SnippetInput />
                        <SnippetCopyButton />
                      </Snippet>
                    </div>
                  </ConversationEmptyState>
                )}

                {/* History Entries */}
                {history.map((entry, idx) => (
                  <div key={entry.id} className="space-y-4">
                    {/* Checkpoint separator between turns */}
                    {idx > 0 && (
                      <Checkpoint>
                        <CheckpointIcon />
                      </Checkpoint>
                    )}

                    {/* User Message */}
                    <Message from="user">
                      <MessageContent>{entry.query}</MessageContent>
                    </Message>

                    {/* Assistant Message */}
                    <Message from="assistant">
                      <MessageContent>
                        {/* Chain of Thought */}
                        {(entry.loading || entry.steps.length > 0) && (
                          <ChainOfThought defaultOpen={entry.loading}>
                            <ChainOfThoughtHeader>
                              {entry.loading
                                ? "Thinking..."
                                : `Completed in ${((entry.durationMs ?? 0) / 1000).toFixed(1)}s`}
                            </ChainOfThoughtHeader>
                            <ChainOfThoughtContent>
                              {entry.steps.map((step, i) => (
                                <ChainOfThoughtStep
                                  key={`${entry.id}-step-${i}`}
                                  label={step.label}
                                  description={step.description}
                                  status={step.status}
                                  icon={TOOL_ICONS[step.toolName ?? ""] ?? ActivityIcon}
                                />
                              ))}
                            </ChainOfThoughtContent>
                          </ChainOfThought>
                        )}

                        {/* Loading State */}
                        {entry.loading && (
                          <div className="flex items-center gap-3 py-2">
                            {/* BISECT: Persona (WebGL2) removed */}
                            <div className="flex size-8 items-center justify-center rounded-full bg-muted animate-pulse">
                              <ActivityIcon className="size-4 text-muted-foreground" />
                            </div>
                            <Shimmer
                              className="text-sm font-medium"
                              duration={1.5}
                            >
                              Fetching system data...
                            </Shimmer>
                          </div>
                        )}

                        {/* Error State */}
                        {entry.error && !entry.loading && (
                          <Terminal output={entry.error} className="mt-2">
                            <TerminalHeader>
                              <TerminalTitle>Error Output</TerminalTitle>
                            </TerminalHeader>
                            <TerminalContent />
                          </Terminal>
                        )}

                        {/* Generated UI Artifact */}
                        {entry.spec && (
                          <>
                            <Artifact>
                              <ArtifactHeader>
                                <ArtifactTitle>System Metrics</ArtifactTitle>
                                <ArtifactActions>
                                  {/* Open in other AI tools */}
                                  <OpenIn query={entry.query}>
                                    <OpenInTrigger>
                                      <Button
                                        variant="ghost"
                                        size="sm"
                                        className="size-8 p-0 text-muted-foreground hover:text-foreground"
                                      >
                                        <ExternalLinkIcon className="size-4" />
                                        <span className="sr-only">Open in...</span>
                                      </Button>
                                    </OpenInTrigger>
                                    <OpenInContent>
                                      <OpenInLabel>Open in another tool</OpenInLabel>
                                      <OpenInSeparator />
                                      <OpenInChatGPT />
                                      <OpenInClaude />
                                      <OpenInv0 />
                                      <OpenInCursor />
                                    </OpenInContent>
                                  </OpenIn>

                                  <CopyButton spec={entry.spec} />
                                  <ArtifactAction
                                    tooltip="Remove"
                                    icon={Trash2Icon}
                                    onClick={() => removeEntry(entry.id)}
                                  />
                                </ArtifactActions>
                              </ArtifactHeader>
                              <ArtifactContent>
                                <div className="space-y-4">
                                  <Renderer
                                    spec={entry.spec}
                                    registry={registry}
                                  />
                                </div>
                              </ArtifactContent>
                            </Artifact>

                            {/* Collapsible raw output */}
                            {entry.rawOutput && (
                              <Task defaultOpen={false}>
                                <TaskTrigger title="View raw Codex output" />
                                <TaskContent>
                                  <TaskItem>
                                    <Terminal output={entry.rawOutput} />
                                  </TaskItem>
                                  {entry.toolsCalled.length > 0 && (
                                    <TaskItem>
                                      <div className="flex flex-wrap gap-1">
                                        {entry.toolsCalled.map((tool) => (
                                          <TaskItemFile key={tool}>{tool}</TaskItemFile>
                                        ))}
                                      </div>
                                    </TaskItem>
                                  )}
                                </TaskContent>
                              </Task>
                            )}

                            {/* Collapsible JSON spec */}
                            <Task defaultOpen={false}>
                              <TaskTrigger title="View JSON spec" />
                              <TaskContent>
                                <TaskItem>
                                  <CodeBlock
                                    code={JSON.stringify(entry.spec, null, 2)}
                                    language="json"
                                    showLineNumbers
                                  />
                                </TaskItem>
                              </TaskContent>
                            </Task>
                          </>
                        )}
                      </MessageContent>

                      {/* Message Toolbar (only for completed messages) */}
                      {!entry.loading && (entry.spec || entry.error) && (
                        <MessageToolbar>
                          <MessageActions>
                            <MessageAction
                              tooltip="Copy response"
                              onClick={() => copyResponse(entry)}
                            >
                              <ClipboardIcon className="size-4" />
                            </MessageAction>
                            <MessageAction
                              tooltip="Retry"
                              onClick={() => {
                                removeEntry(entry.id);
                                generate(entry.query);
                              }}
                            >
                              <RefreshCwIcon className="size-4" />
                            </MessageAction>
                            <MessageAction
                              tooltip="Remove"
                              onClick={() => removeEntry(entry.id)}
                            >
                              <Trash2Icon className="size-4" />
                            </MessageAction>
                          </MessageActions>
                          {entry.durationMs != null && (
                            <span className="text-xs text-muted-foreground">
                              {(entry.durationMs / 1000).toFixed(1)}s
                            </span>
                          )}
                        </MessageToolbar>
                      )}
                    </Message>
                  </div>
                ))}
              </ConversationContent>
              <ConversationScrollButton />

              {/* Conversation download */}
              {conversationMessages.length > 0 && (
                <ConversationDownload
                  messages={conversationMessages}
                  filename={`system-monitor-${new Date().toISOString().slice(0, 10)}.md`}
                />
              )}
            </Conversation>

            {/* ─── Input Area ─── */}
            <div className="shrink-0 border-t bg-background">
              <div className="mx-auto max-w-3xl px-4 py-4">
                {/* Suggestions below input when history exists */}
                {hasHistory && !loading && (
                  <Suggestions className="mb-3 gap-2">
                    {SUGGESTIONS.slice(0, 3).map((s) => (
                      <Suggestion
                        key={s}
                        suggestion={s}
                        onClick={handleSuggestion}
                        className="text-xs"
                      />
                    ))}
                  </Suggestions>
                )}
                <PromptInput
                  onSubmit={handleSubmit}
                  className="rounded-xl shadow-sm"
                >
                  <PromptInputTextarea
                    placeholder="Ask about your system metrics..."
                    disabled={loading}
                  />
                  <PromptInputFooter>
                    <PromptInputTools>
                      <span className="text-xs text-muted-foreground">
                        Enter to send
                      </span>
                    </PromptInputTools>
                    <div className="flex items-center gap-2">
                      {/* BISECT: SpeechInput (Web Speech API) removed */}
                      <PromptInputSubmit
                        disabled={loading}
                        status={loading ? "submitted" : "ready" as any}
                      />
                    </div>
                  </PromptInputFooter>
                </PromptInput>
              </div>
            </div>
          </div>
        </ActionProvider>
      </DataProvider>
    </TooltipProvider>
  );
}
