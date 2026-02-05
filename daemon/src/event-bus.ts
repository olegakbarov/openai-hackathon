import type { AppServerEvent, IEventBus } from "./types.js";

/**
 * Simple typed pub/sub for broadcasting AppServerEvent notifications.
 *
 * Events are fire-and-forget: no persistence, no replay.
 * Handlers are called synchronously in subscription order.
 */
export class EventBus implements IEventBus {
  private handlers: Set<(event: AppServerEvent) => void> = new Set();

  /**
   * Subscribe to all events.
   * @returns An unsubscribe function — call it to stop receiving events.
   */
  subscribe(handler: (event: AppServerEvent) => void): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  /**
   * Broadcast an event to all current subscribers synchronously.
   */
  emit(event: AppServerEvent): void {
    for (const handler of this.handlers) {
      handler(event);
    }
  }
}
