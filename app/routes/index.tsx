import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import type { Spec } from "@json-render/core";
import {
  Renderer,
  DataProvider,
  ActionProvider,
} from "@json-render/react";
import { registry } from "@/lib/registry";
import { generateUI } from "@/lib/generate-ui";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Spinner } from "@/components/ui/spinner";
import { Send } from "lucide-react";

export const Route = createFileRoute("/")({
  component: Home,
});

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

function Home() {
  const [spec, setSpec] = useState<Spec | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");

  async function onSubmit() {
    const trimmed = query.trim();
    if (!trimmed || loading) return;

    setLoading(true);
    setError(null);

    try {
      // Server function returns Spec as a JSON string to avoid serialization issues
      const jsonStr = await generateUI({ data: { query: trimmed } });
      setSpec(JSON.parse(jsonStr as string) as Spec);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoading(false);
    }
  }

  function handleKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>) {
    if (e.key === "Enter" && !e.shiftKey) {
      e.preventDefault();
      onSubmit();
    }
  }

  return (
    <DataProvider initialData={{}}>
      <ActionProvider handlers={actionHandlers}>
        <div className="flex flex-col h-screen bg-background">
          {/* Generated UI area */}
          <div className="flex-1 overflow-auto p-6">
            {spec && (
              <div className="max-w-3xl mx-auto space-y-4">
                <Renderer spec={spec} registry={registry} />
              </div>
            )}

            {loading && (
              <div className="flex items-center justify-center gap-2 py-12 text-muted-foreground">
                <Spinner className="size-5" />
                <span>Generating UI...</span>
              </div>
            )}

            {error && (
              <div className="max-w-3xl mx-auto rounded-lg border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive">
                <p className="font-medium">Generation failed</p>
                <pre className="mt-2 whitespace-pre-wrap text-xs opacity-80">
                  {error}
                </pre>
              </div>
            )}

            {!spec && !loading && !error && (
              <div className="flex flex-col items-center justify-center h-full text-muted-foreground">
                <p className="text-lg font-medium">Describe a UI to generate</p>
                <p className="text-sm mt-1">
                  e.g. "build a signup form" or "dashboard with sales metrics"
                </p>
              </div>
            )}
          </div>

          {/* Input bar */}
          <div className="border-t bg-background p-4">
            <div className="max-w-3xl mx-auto flex gap-2">
              <Textarea
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Describe the UI you want to build..."
                className="min-h-[44px] max-h-[120px] resize-none"
                rows={1}
              />
              <Button
                onClick={onSubmit}
                disabled={loading || !query.trim()}
                size="icon"
                className="shrink-0 self-end"
              >
                {loading ? <Spinner /> : <Send className="size-4" />}
              </Button>
            </div>
          </div>
        </div>
      </ActionProvider>
    </DataProvider>
  );
}
