import type { Router } from "../router.js";

/**
 * Register health-check handlers.
 */
export function registerHealthHandlers(router: Router): void {
  router.register("ping", async () => {
    return { ok: true };
  });
}
