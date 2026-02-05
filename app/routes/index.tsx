import { useCallback, useRef, useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import type { Spec } from "@json-render/core";
import {
  Renderer,
  DataProvider,
  ActionProvider,
} from "@json-render/react";
import { registry } from "@/lib/registry";
import { generateUI } from "@/lib/generate-ui";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Spinner } from "@/components/ui/spinner";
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
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  CopyIcon,
  LayoutDashboardIcon,
  SparklesIcon,
  Trash2Icon,
  WandSparklesIcon,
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
  error: string | null;
  loading: boolean;
}

// ---------------------------------------------------------------------------
// Action handlers for json-render
// ---------------------------------------------------------------------------

const actionHandlers: Record<string, (params: Record<string, unknown>) => unknown> = {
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

const SUGGESTIONS = [
  "A signup form with email and password",
  "Dashboard with sales metrics",
  "Pricing table with 3 tiers",
  "Settings page with tabs",
  "User profile card",
  "Data table with filtering",
];

// ---------------------------------------------------------------------------
// Home
// ---------------------------------------------------------------------------

function Home() {
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const scrollToBottom = useCallback(() => {
    requestAnimationFrame(() => {
      scrollRef.current?.scrollTo({
        top: scrollRef.current.scrollHeight,
        behavior: "smooth",
      });
    });
  }, []);

  const generate = useCallback(
    async (query: string) => {
      const trimmed = query.trim();
      if (!trimmed || loading) return;

      const id = crypto.randomUUID();

      setHistory((prev) => [
        ...prev,
        { id, query: trimmed, spec: null, error: null, loading: true },
      ]);
      setLoading(true);
      scrollToBottom();

      try {
        const jsonStr = await generateUI({ data: { query: trimmed } });
        const spec = JSON.parse(jsonStr as string) as Spec;
        setHistory((prev) =>
          prev.map((e) => (e.id === id ? { ...e, spec, loading: false } : e))
        );
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        setHistory((prev) =>
          prev.map((e) =>
            e.id === id ? { ...e, error: message, loading: false } : e
          )
        );
      } finally {
        setLoading(false);
        scrollToBottom();
      }
    },
    [loading, scrollToBottom]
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

  const copySpec = useCallback((spec: Spec) => {
    navigator.clipboard.writeText(JSON.stringify(spec, null, 2));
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
                  <WandSparklesIcon className="size-4 text-primary-foreground" />
                </div>
                <div>
                  <h1 className="text-sm font-semibold leading-none">
                    UI Generator
                  </h1>
                  <p className="mt-0.5 text-xs text-muted-foreground">
                    Describe any interface, get it instantly
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {hasHistory && (
                  <Badge variant="secondary" className="text-xs">
                    {history.length} generation{history.length !== 1 && "s"}
                  </Badge>
                )}
                <Badge variant="outline" className="gap-1 text-xs">
                  <SparklesIcon className="size-3" />
                  Codex
                </Badge>
              </div>
            </header>

            {/* ─── Content ─── */}
            <div className="flex-1 overflow-hidden">
              <ScrollArea className="h-full" ref={scrollRef}>
                <div className="mx-auto max-w-3xl px-4 py-6">
                  {/* Empty State */}
                  {!hasHistory && !loading && (
                    <div className="flex flex-col items-center justify-center py-24">
                      <div className="flex size-16 items-center justify-center rounded-2xl bg-primary/10">
                        <LayoutDashboardIcon className="size-8 text-primary" />
                      </div>
                      <h2 className="mt-6 text-xl font-semibold">
                        What would you like to build?
                      </h2>
                      <p className="mt-2 max-w-md text-center text-sm text-muted-foreground">
                        Describe any UI component or page layout and watch it
                        come to life. Powered by AI with a rich component
                        library.
                      </p>
                      <Separator className="my-8 max-w-xs" />
                      <p className="mb-3 text-xs font-medium text-muted-foreground">
                        Try one of these
                      </p>
                      <Suggestions className="max-w-lg flex-wrap justify-center gap-2">
                        {SUGGESTIONS.map((s) => (
                          <Suggestion
                            key={s}
                            suggestion={s}
                            onClick={handleSuggestion}
                          />
                        ))}
                      </Suggestions>
                    </div>
                  )}

                  {/* History Entries */}
                  {history.map((entry) => (
                    <div key={entry.id} className="mb-8">
                      {/* User Query */}
                      <div className="mb-4 flex items-start justify-end">
                        <div className="max-w-[80%] rounded-2xl bg-secondary px-4 py-3 text-sm">
                          {entry.query}
                        </div>
                      </div>

                      {/* Loading State */}
                      {entry.loading && (
                        <div className="flex items-center gap-3 py-4">
                          <Spinner className="size-4" />
                          <Shimmer
                            className="text-sm font-medium"
                            duration={1.5}
                          >
                            Generating your UI...
                          </Shimmer>
                        </div>
                      )}

                      {/* Error State */}
                      {entry.error && (
                        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm">
                          <p className="font-medium text-destructive">
                            Generation failed
                          </p>
                          <pre className="mt-2 whitespace-pre-wrap text-xs text-destructive/80">
                            {entry.error}
                          </pre>
                          <Button
                            variant="outline"
                            size="sm"
                            className="mt-3"
                            onClick={() => {
                              removeEntry(entry.id);
                              generate(entry.query);
                            }}
                          >
                            Retry
                          </Button>
                        </div>
                      )}

                      {/* Generated UI Artifact */}
                      {entry.spec && (
                        <Artifact>
                          <ArtifactHeader>
                            <ArtifactTitle>Generated UI</ArtifactTitle>
                            <ArtifactActions>
                              <ArtifactAction
                                tooltip="Copy JSON spec"
                                icon={CopyIcon}
                                onClick={() => copySpec(entry.spec!)}
                              />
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
                      )}
                    </div>
                  ))}
                </div>
              </ScrollArea>
            </div>

            {/* ─── Input Area ─── */}
            <div className="shrink-0 border-t bg-background">
              <div className="mx-auto max-w-3xl px-4 py-4">
                <PromptInput
                  onSubmit={handleSubmit}
                  className="rounded-xl shadow-sm"
                >
                  <PromptInputTextarea
                    placeholder="Describe the UI you want to build..."
                    disabled={loading}
                  />
                  <PromptInputFooter>
                    <PromptInputTools>
                      <span className="text-xs text-muted-foreground">
                        Enter to send
                      </span>
                    </PromptInputTools>
                    <PromptInputSubmit
                      disabled={loading}
                      status={loading ? "submitted" : "ready" as any}
                    />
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
