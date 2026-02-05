import type { PromptMetadata } from "xmcp";

export const metadata: PromptMetadata = {
  name: "diagnose-performance",
  title: "Diagnose Performance",
  description:
    "Guides an LLM to collect CPU, memory, disk, and process data, then diagnose performance bottlenecks.",
};

export default function diagnosePerformance() {
  return {
    messages: [
      {
        role: "user",
        content: [
          "Please diagnose any performance issues on this system. Follow these steps:",
          "",
          "1. Call `system.overview` to get a quick health snapshot",
          "2. If CPU load is high (>70%), call `system.cpu` for detailed CPU info",
          "3. If memory usage is high (>80%), call `system.memory` for RAM details",
          "4. Call `system.process.top` with sortBy='cpu' to find CPU-hungry processes",
          "5. Call `system.process.top` with sortBy='memory' to find memory-hungry processes",
          "6. If disk usage is high (>85%), call `system.disk` for disk details",
          "7. Check `system.alerts.check` for any breached thresholds",
          "8. If history is available, call `system.trend` for cpu.load and memory.percent",
          "",
          "Summarize your findings with:",
          "- Current system health (good/warning/critical)",
          "- Top resource consumers",
          "- Any concerning trends",
          "- Specific recommendations to improve performance",
        ].join("\n"),
      },
    ],
  };
}
