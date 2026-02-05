import type { Handler, HandlerContext } from "./types.js";

/**
 * Method-to-handler dispatch table.
 *
 * Handlers are registered by method name. When a request arrives,
 * `handle()` looks up the handler and invokes it with the parsed params
 * and a shared HandlerContext. Unknown methods throw.
 */
export class Router {
  private handlers: Map<string, Handler> = new Map();

  /** Register a handler for the given RPC method name. */
  register(method: string, handler: Handler): void {
    this.handlers.set(method, handler);
  }

  /**
   * Dispatch a method call to the registered handler.
   *
   * @throws Error with message `"unknown method: <name>"` if no handler is registered.
   * @throws Re-throws any error thrown by the handler itself.
   */
  async handle(method: string, params: unknown, ctx: HandlerContext): Promise<unknown> {
    const handler = this.handlers.get(method);
    if (!handler) {
      throw new Error(`unknown method: ${method}`);
    }
    return handler(params, ctx);
  }
}
