# Codex Monitor

An AI-powered system monitoring dashboard that generates interactive UIs from natural language. Built with React 19, TanStack Start, and OpenAI's Codex CLI.

## Architecture

The project is a monorepo with three services:

| Service | Description | Default Port |
|---------|-------------|-------------|
| **Web UI** | React dashboard with AI-driven UI generation | 3000 |
| **Daemon** | TCP JSON-RPC server for workspace & session management | 4732 |
| **MCP Server** | System info server exposing CPU, memory, disk, network metrics | 3001 |

## Prerequisites

- **Node.js** >= 18
- **npm**
- **OpenAI API key** (for AI-powered UI generation)

## Setup

1. **Clone and install dependencies:**

```bash
git clone <repo-url>
cd openai-hackathon
npm install
```

npm workspaces will also install dependencies for `daemon/` and `mcp/system-info/`.

2. **Create a `.env` file** in the project root:

```
OPENAI_API_KEY=your-api-key-here
```

## Running

Start all three services in separate terminals:

```bash
# Terminal 1 — Web UI (React + Vite dev server)
npm run dev

# Terminal 2 — Codex Monitor Daemon (TCP server)
npm run daemon

# Terminal 3 — MCP System Info server
npm run mcp
```

For production:

```bash
npm run build
npm run start
```

## Usage

Open `http://localhost:3000` in your browser. The main interface provides:

- **System monitoring** — real-time CPU, memory, disk, and network stats
- **Process monitoring** — top processes by CPU/memory usage
- **AI UI generation** — type natural language prompts to generate interactive dashboard components on the fly
- **Alert management** — configure threshold-based alerts for system metrics
- **System actions** — kill processes, open files/folders, and launch URLs

## Project Structure

```
openai-hackathon/
├── app/                     # Frontend (TanStack Start + React 19)
│   ├── routes/              # File-based routing
│   ├── components/ui/       # shadcn/ui component library
│   ├── components/ai-elements/  # Custom AI UI elements
│   ├── lib/                 # Server functions, clients, utilities
│   └── hooks/               # React hooks
├── daemon/                  # Codex Monitor Daemon (TCP JSON-RPC)
│   ├── src/handlers/        # RPC method handlers
│   └── src/                 # Server, sessions, workspace management
├── mcp/system-info/         # MCP System Info Server (xmcp)
│   └── src/tools/           # 19+ system monitoring tools
└── skills/                  # Agent skill definitions
```

## Environment Variables

| Variable | Required | Default | Description |
|----------|----------|---------|-------------|
| `OPENAI_API_KEY` | Yes | — | OpenAI API key for Codex integration |
| `CODEX_DAEMON_HOST` | No | `127.0.0.1` | Daemon TCP host |
| `CODEX_DAEMON_PORT` | No | `4732` | Daemon TCP port |
| `MCP_URL` | No | `http://127.0.0.1:3001/mcp` | MCP server endpoint |

## Tech Stack

- **Frontend:** React 19, TanStack Start/Router, Tailwind CSS, shadcn/ui, Radix UI, Recharts, json-render
- **Backend:** Vinxi, TypeScript, Vite
- **Daemon:** Node.js TCP server, JSON-RPC protocol
- **MCP:** xmcp framework, systeminformation
- **AI:** OpenAI Codex CLI, Vercel AI SDK

## Scripts

| Command | Description |
|---------|-------------|
| `npm run dev` | Start web UI dev server with hot reload |
| `npm run build` | Production build |
| `npm run start` | Start production server |
| `npm run daemon` | Start the Codex Monitor Daemon |
| `npm run mcp` | Start the MCP System Info server |

## Logs

Runtime logs are written to `.logs/`:

- `web-ui.log` — Web UI server logs
- `daemon.log` — Daemon logs
- `mcp-system-info.log` — MCP server logs
