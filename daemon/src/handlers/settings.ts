import * as fs from "node:fs/promises";
import * as path from "node:path";
import type { Router } from "../router.js";
import type { HandlerContext, AppSettings } from "../types.js";
import { DEFAULT_APP_SETTINGS } from "../types.js";
import { resolveCodexHome } from "../codex-home.js";
import { logDebug, logInfo, logWarn } from "../logger.js";

/** The four experimental feature flags stored in config.toml [features] section. */
const FEATURE_FLAG_KEYS = [
  "experimentalCollabEnabled",
  "experimentalCollaborationModesEnabled",
  "experimentalSteerEnabled",
  "experimentalUnifiedExecEnabled",
] as const;

/** Mapping from AppSettings key to config.toml [features] key. */
const TOML_KEY_MAP: Record<string, string> = {
  experimentalCollabEnabled: "experimental_collab_enabled",
  experimentalCollaborationModesEnabled:
    "experimental_collaboration_modes_enabled",
  experimentalSteerEnabled: "experimental_steer_enabled",
  experimentalUnifiedExecEnabled: "experimental_unified_exec_enabled",
};

/**
 * Register app settings handlers.
 */
export function registerSettingsHandlers(router: Router): void {
  // ── get_app_settings ──

  router.register(
    "get_app_settings",
    async (_params: unknown, ctx: HandlerContext) => {
      logDebug("settings", "get_app_settings");
      // Read persisted settings
      const persisted = await ctx.persistence.readJSON<Partial<AppSettings>>(
        "settings.json",
        {},
      );
      const settings: AppSettings = { ...DEFAULT_APP_SETTINGS, ...persisted };

      // Merge feature flags from config.toml
      try {
        const codexHome = resolveCodexHome(process.cwd());
        const configPath = path.join(codexHome, "config.toml");
        const flags = await readFeatureFlags(configPath);

        for (const key of FEATURE_FLAG_KEYS) {
          const tomlKey = TOML_KEY_MAP[key];
          if (tomlKey && tomlKey in flags) {
            (settings as Record<string, unknown>)[key] = flags[tomlKey];
          }
        }
      } catch {
        logWarn("settings", "config.toml not read (defaults used)");
        // config.toml may not exist — that's fine, use defaults
      }

      return settings;
    },
  );

  // ── update_app_settings ──

  router.register(
    "update_app_settings",
    async (params: unknown, ctx: HandlerContext) => {
      const { settings } = params as { settings: AppSettings };
      logInfo("settings", "update_app_settings");

      // Best-effort: write feature flags to config.toml [features] section
      try {
        const codexHome = resolveCodexHome(process.cwd());
        const configPath = path.join(codexHome, "config.toml");
        await writeFeatureFlags(configPath, settings);
      } catch {
        logWarn("settings", "failed to write config.toml (continuing)");
        // Best-effort — don't fail the update
      }

      // Persist full settings to settings.json
      await ctx.persistence.writeJSON("settings.json", settings);

      return settings;
    },
  );

  // ── get_codex_config_path ──

  router.register(
    "get_codex_config_path",
    async (_params: unknown, _ctx: HandlerContext) => {
      logDebug("settings", "get_codex_config_path");
      let codexHome: string;
      try {
        codexHome = resolveCodexHome(process.cwd());
      } catch {
        throw new Error("Unable to resolve CODEX_HOME");
      }
      if (!codexHome) {
        throw new Error("Unable to resolve CODEX_HOME");
      }
      return path.join(codexHome, "config.toml");
    },
  );
}

// ── config.toml helpers ──

/**
 * Read feature flags from [features] section of a TOML config file.
 * Simple line-by-line parser — only handles the [features] section
 * with key = value pairs (boolean values).
 */
async function readFeatureFlags(
  configPath: string,
): Promise<Record<string, boolean>> {
  const flags: Record<string, boolean> = {};

  let content: string;
  try {
    content = await fs.readFile(configPath, "utf-8");
  } catch {
    return flags;
  }

  const lines = content.split("\n");
  let inFeatures = false;

  for (const line of lines) {
    const trimmed = line.trim();

    // Section header
    if (trimmed.startsWith("[")) {
      inFeatures = trimmed === "[features]";
      continue;
    }

    if (!inFeatures) continue;

    // Skip empty lines and comments
    if (trimmed === "" || trimmed.startsWith("#")) continue;

    // Parse key = value
    const eqIdx = trimmed.indexOf("=");
    if (eqIdx === -1) continue;

    const key = trimmed.slice(0, eqIdx).trim();
    const value = trimmed.slice(eqIdx + 1).trim();

    if (value === "true") {
      flags[key] = true;
    } else if (value === "false") {
      flags[key] = false;
    }
  }

  return flags;
}

/**
 * Write feature flags to the [features] section of a TOML config file.
 * Preserves other sections. Creates the file if it doesn't exist.
 */
async function writeFeatureFlags(
  configPath: string,
  settings: AppSettings,
): Promise<void> {
  let existingContent = "";
  try {
    existingContent = await fs.readFile(configPath, "utf-8");
  } catch {
    // File doesn't exist — we'll create it
  }

  // Build the new [features] section content
  const featureLines: string[] = [];
  for (const appKey of FEATURE_FLAG_KEYS) {
    const tomlKey = TOML_KEY_MAP[appKey];
    if (tomlKey) {
      const value = (settings as Record<string, unknown>)[appKey];
      if (typeof value === "boolean") {
        featureLines.push(`${tomlKey} = ${value}`);
      }
    }
  }
  const newFeaturesBlock = "[features]\n" + featureLines.join("\n") + "\n";

  let newContent: string;

  if (existingContent.includes("[features]")) {
    // Replace the existing [features] section
    const lines = existingContent.split("\n");
    const outputLines: string[] = [];
    let inFeatures = false;
    let featuresWritten = false;

    for (const line of lines) {
      const trimmed = line.trim();

      if (trimmed === "[features]") {
        // Write our new features block
        outputLines.push(newFeaturesBlock.trimEnd());
        inFeatures = true;
        featuresWritten = true;
        continue;
      }

      if (inFeatures) {
        // Skip old feature lines until we hit a new section or end
        if (trimmed.startsWith("[")) {
          inFeatures = false;
          outputLines.push(line);
        }
        // else skip the old feature line
        continue;
      }

      outputLines.push(line);
    }

    if (!featuresWritten) {
      outputLines.push("");
      outputLines.push(newFeaturesBlock.trimEnd());
    }

    newContent = outputLines.join("\n");
  } else {
    // Append [features] section
    newContent = existingContent.trimEnd() + "\n\n" + newFeaturesBlock;
  }

  // Ensure parent directory exists
  await fs.mkdir(path.dirname(configPath), { recursive: true });
  await fs.writeFile(configPath, newContent, "utf-8");
}
