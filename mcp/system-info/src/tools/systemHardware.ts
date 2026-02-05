import { z } from "zod";
import type { InferSchema, ToolMetadata } from "xmcp";
import { hardwareCollectors, collectSections } from "../lib/collectors";
import { formatBytes } from "../lib/format";

const schema = {
  format: z.enum(["raw", "summary"]).optional().default("summary"),
};

export const metadata: ToolMetadata = {
  name: "system.hardware",
  description:
    "Hardware inventory: GPU, audio devices, battery, USB, Bluetooth, and printers.",
  annotations: { readOnlyHint: true },
};

export default async function systemHardware(args: InferSchema<typeof schema>) {
  const { data, errors } = await collectSections(hardwareCollectors());

  if (args.format === "raw") {
    return JSON.stringify({ collectedAt: new Date().toISOString(), sections: data, errors });
  }

  const system = data.system as Record<string, unknown> | undefined;
  const graphics = data.graphics as { controllers?: Array<Record<string, unknown>>; displays?: Array<Record<string, unknown>> } | undefined;
  const battery = data.battery as Record<string, unknown> | undefined;
  const audio = data.audio as Array<Record<string, unknown>> | undefined;
  const usb = data.usb as Array<Record<string, unknown>> | undefined;
  const bluetooth = data.bluetoothDevices as Array<Record<string, unknown>> | undefined;
  const printers = data.printer as Array<Record<string, unknown>> | undefined;

  const lines: string[] = [];

  if (system) {
    lines.push(
      `System: ${system.manufacturer} ${system.model} (${system.version ?? ""})`
    );
  }

  if (graphics?.controllers && graphics.controllers.length > 0) {
    lines.push("GPUs:");
    for (const gpu of graphics.controllers) {
      const vram = Number(gpu.vram);
      lines.push(
        `  ${gpu.model}${vram > 0 ? ` (${formatBytes(vram * 1024 * 1024)})` : ""}`
      );
    }
  }

  if (graphics?.displays && graphics.displays.length > 0) {
    lines.push("Displays:");
    for (const d of graphics.displays) {
      lines.push(
        `  ${d.model}: ${d.resolutionX}x${d.resolutionY}`
      );
    }
  }

  if (battery) {
    const hasBat = battery.hasBattery;
    if (hasBat) {
      lines.push(
        `Battery: ${battery.percent}% ${battery.isCharging ? "(charging)" : "(discharging)"} — ${battery.timeRemaining}min remaining`
      );
    } else {
      lines.push("Battery: none");
    }
  }

  if (Array.isArray(audio) && audio.length > 0) {
    lines.push(`Audio: ${audio.map((a) => a.name).join(", ")}`);
  }

  if (Array.isArray(usb) && usb.length > 0) {
    lines.push(`USB devices: ${usb.length}`);
  }

  if (Array.isArray(bluetooth) && bluetooth.length > 0) {
    lines.push(`Bluetooth: ${bluetooth.map((b) => b.name).join(", ")}`);
  }

  if (Array.isArray(printers) && printers.length > 0) {
    lines.push(`Printers: ${printers.map((p) => p.name).join(", ")}`);
  }

  if (Object.keys(errors).length > 0) {
    lines.push(`\nUnavailable: ${Object.keys(errors).join(", ")}`);
  }

  return lines.join("\n");
}

export { schema };
