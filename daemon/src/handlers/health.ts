import type { Router } from "../router.js";
import { logDebug } from "../logger.js";

/**
 * Register health-check handlers.
 */
export function registerHealthHandlers(router: Router): void {
  router.register("ping", async () => {
    logDebug("health", "ping");
    return { ok: true };
  });
}
