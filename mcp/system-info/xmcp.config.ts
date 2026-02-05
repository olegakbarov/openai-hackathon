import { type XmcpConfig } from "xmcp";

const truthy = new Set(["1", "true", "yes", "on"]);
const debug = process.env.MCP_VERBOSE
  ? truthy.has(process.env.MCP_VERBOSE.toLowerCase())
  : true;

const config: XmcpConfig = {
  http: {
    port: 3001,
    host: "127.0.0.1",
    endpoint: "/mcp",
    bodySizeLimit: 10485760,
    debug
  },
  stdio: true,
  paths: {
    tools: "src/tools",
    prompts: "src/prompts"
  }
};

export default config;
