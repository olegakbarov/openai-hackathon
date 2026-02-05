import type { PromptMetadata } from "xmcp";

export const metadata: PromptMetadata = {
  name: "capacity-report",
  title: "Capacity Report",
  description:
    "Guides an LLM to produce a comprehensive capacity utilization report.",
};

export default function capacityReport() {
  return {
    messages: [
      {
        role: "user",
        content: [
          "Please generate a capacity utilization report for this system. Collect the following data:",
          "",
          "1. Call `system.overview` for the overall health snapshot",
          "2. Call `system.cpu` for detailed CPU capacity",
          "3. Call `system.memory` for RAM capacity and DIMM layout",
          "4. Call `system.disk` for storage capacity across all filesystems",
          "5. Call `system.network` for network interface capacity",
          "6. Call `system.hardware` for GPU and peripheral inventory",
          "7. Call `system.docker` for container resource usage (if Docker is available)",
          "8. If trend data is available, call `system.trend` for cpu.load, memory.percent",
          "",
          "Produce a structured report with these sections:",
          "- Executive Summary (1-2 sentences on overall capacity health)",
          "- CPU Utilization (current load, core count, headroom)",
          "- Memory Utilization (used/total, swap status, growth concerns)",
          "- Storage Utilization (per-filesystem usage, any near-full volumes)",
          "- Network Status (active interfaces, throughput)",
          "- Resource Trends (if history available)",
          "- Recommendations (specific actions to optimize capacity)",
        ].join("\n"),
      },
    ],
  };
}
