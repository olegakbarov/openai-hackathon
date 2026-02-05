import { type XmcpConfig } from "xmcp";

const config: XmcpConfig = {
  http: {
    port: 3001,
    host: "127.0.0.1",
    endpoint: "/mcp",
    bodySizeLimit: 10485760,
    debug: false
  },
  stdio: true,
  paths: {
    tools: "src/tools",
    prompts: false,
    resources: false
  }
};

export default config;
