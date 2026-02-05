# Prototype Roadmap: Chat UI → Codex JSON-RPC → MCP UI Picker → json-render

This roadmap implements a prototype where a chat UI sends messages to a Codex JSON-RPC daemon. The daemon is only allowed to use a single MCP tool (xmcp-based) that returns json-render UI patches. The browser streams patches and renders the UI.

## A) Repository layout (proposed)
- MCP server: `/Users/venge/Code/openai-hackathon/mcp/ui-picker/`
- JSON-RPC daemon: `/Users/venge/Code/openai-hackathon/daemon/`
- Webapp UI + renderer: `/Users/venge/Code/openai-hackathon/app/`
- Catalog + registry:
  - `/Users/venge/Code/openai-hackathon/app/lib/ui-catalog.ts`
  - `/Users/venge/Code/openai-hackathon/app/components/ui-registry.tsx`

## B) XMCP “UI Picker” server (same machine)
1) Bootstrap XMCP
   - Run `npx init-xmcp@latest` in `/Users/venge/Code/openai-hackathon/mcp/ui-picker/`.
   - Confirm a `tools/` directory exists.

2) Implement one tool: `ui.pick`
   - File: `/Users/venge/Code/openai-hackathon/mcp/ui-picker/tools/uiPick.ts`
   - Input schema:
     - `prompt: string`
     - `currentTree?: UITree`
     - `mode?: "generate" | "edit"`
   - Output:
     - For streaming prototype: `{ patches: PatchOp[] }` (array).
     - Later: true streaming once xmcp tool streaming is supported.

3) Enforce tool-only behavior
   - This MCP server is the only thing Codex can call.
   - It must only output json-render-compatible patches.
   - It must only use the catalog component names.

4) Hook to model (inside MCP tool)
   - Build a prompt from the catalog.
   - Generate patch ops (or full tree) and validate against catalog.

## C) json-render guardrails
1) Catalog
   - File: `/Users/venge/Code/openai-hackathon/app/lib/ui-catalog.ts`
   - Zod schemas for each allowed component and props.
   - Keep the first pass minimal (6–10 components).

2) Registry
   - File: `/Users/venge/Code/openai-hackathon/app/components/ui-registry.tsx`
   - Map catalog component names to `/Users/venge/Code/openai-hackathon/app/components/ui/`.
   - Normalize props (e.g., `label` → children).

3) Validation
   - Reject tool output that doesn’t conform to the catalog.

## D) JSON-RPC daemon (build per spec)
1) Implement daemon in `/Users/venge/Code/openai-hackathon/daemon/`
   - TCP server, line-delimited JSON.
   - Auth handshake.
   - Workspace/worktree management.
   - Spawn `codex app-server` per workspace.
   - Broadcast `app-server-event` to clients.

2) Enforce only MCP tool access
   - Configure `codex app-server` to load exactly one skill: your `ui-picker` MCP server.
   - Ensure `CODEX_HOME` points to a directory with only that skill configured.

3) Streaming behavior
   - MCP tool returns `{ patches: PatchOp[] }`.
   - Daemon emits patches as `app-server-event` in JSONL form.
   - This simulates streaming until xmcp supports true streaming tools.

## E) Webapp bridge + chat UI
1) Chat UI
   - File: `/Users/venge/Code/openai-hackathon/app/routes/index.tsx`
   - Simple chat input → submit.
   - Display both text messages and rendered UI.

2) Bridge endpoint
   - File: `/Users/venge/Code/openai-hackathon/app/routes/api/chat.ts`
   - Creates a JSON-RPC client connection to daemon.
   - Sends `send_user_message` to daemon.
   - Opens SSE or streaming response that forwards `app-server-event` patches.

3) Renderer
   - Use `useUIStream` (or a small custom patch applier) to consume patches.
   - Pass UITree + registry into Renderer.

## F) End-to-end data flow
1) Browser sends chat message → `/api/chat`.
2) Webapp forwards to daemon using JSON-RPC (`send_user_message`).
3) Daemon sends to `codex app-server` (per spec).
4) App-server calls MCP tool `ui.pick`.
5) Tool returns patch array → daemon emits patches as `app-server-event`.
6) Webapp streams patches to browser.
7) Browser applies patches and renders UI.

## G) Prototype hardening
- Add a “golden prompts” list for demos.
- If MCP tool output fails validation: return a safe fallback tree.
- Log prompt + latency for demo confidence.

## Notes on streaming
- For prototype: stream by chunking patch array into JSONL lines.
- Later: switch to true streaming from MCP tool when supported.
