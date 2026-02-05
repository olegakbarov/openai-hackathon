import * as fs from "node:fs/promises";
import * as path from "node:path";

import type { IPersistence } from "./types.js";

/**
 * Atomic JSON file read/write.
 *
 * - `readJSON` returns a parsed object or the provided fallback if the file
 *   is missing or contains invalid JSON.
 * - `writeJSON` writes to a `.tmp` file then renames it into place (atomic on
 *   POSIX), preventing corruption on crash.
 * - All writes are serialized through a promise chain so concurrent calls to
 *   `writeJSON` on the same Persistence instance cannot race.
 */
export class Persistence implements IPersistence {
  private writeChain: Promise<void> = Promise.resolve();

  constructor(private readonly dataDir: string) {}

  /**
   * Read and parse a JSON file from `dataDir`.
   * Returns `fallback` if the file does not exist or is not valid JSON.
   */
  async readJSON<T>(filename: string, fallback: T): Promise<T> {
    const filePath = path.join(this.dataDir, filename);
    try {
      const raw = await fs.readFile(filePath, "utf-8");
      return JSON.parse(raw) as T;
    } catch {
      // File missing, permission error, or invalid JSON — return fallback.
      return fallback;
    }
  }

  /**
   * Atomically write a JSON file into `dataDir`.
   *
   * Writes are serialized: if two callers invoke `writeJSON` concurrently,
   * the second write will not begin until the first has completed its rename.
   */
  writeJSON(filename: string, data: unknown): Promise<void> {
    this.writeChain = this.writeChain.then(() => this._doWrite(filename, data));
    return this.writeChain;
  }

  // ── internal ──

  private async _doWrite(filename: string, data: unknown): Promise<void> {
    await fs.mkdir(this.dataDir, { recursive: true });

    const filePath = path.join(this.dataDir, filename);
    const tmpPath = filePath + ".tmp";

    await fs.writeFile(tmpPath, JSON.stringify(data, null, 2) + "\n", "utf-8");
    await fs.rename(tmpPath, filePath);
  }
}
