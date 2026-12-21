// All readers created in a warm server instance share these slots. Pace the
// start of requests, leaving network and database work free to overlap.
export function pacedReads(spacingMs: number) {
  let queue = Promise.resolve();
  let nextStart = 0;
  const reserve = () => {
    queue = queue.then(async () => {
      while (nextStart > Date.now()) {
        await new Promise<void>((resolve) => setTimeout(resolve, nextStart - Date.now()));
      }
      nextStart = Date.now() + spacingMs;
    });
    return queue;
  };
  return async function read<T>(request: () => Promise<T>): Promise<T> {
    for (let attempt = 0; ; attempt++) {
      await reserve();
      try {
        return await request();
      } catch (error) {
        const status = httpStatus(error);
        if (status !== 429 && status !== 502 && status !== 503 && status !== 504) throw error;
        // A 429 applies to other apps in this batch too. Don't let a queued
        // call ignore the cooldown while the rejected call is waiting.
        nextStart = Math.max(nextStart, Date.now() + 1000 * 2 ** attempt);
        if (attempt >= 2) throw new Error(status === 429 ? "HELIUS_RATE_LIMITED" : "HELIUS_UNAVAILABLE", { cause: error });
      }
    }
  };
}

function httpStatus(value: unknown): number | undefined {
  if (!value || typeof value !== "object") return;
  const error = value as { status?: number; statusCode?: number; context?: { statusCode?: number }; response?: { status?: number } };
  return error.context?.statusCode ?? error.response?.status ?? error.statusCode ?? error.status;
}

export const rpcRead = pacedReads(150);
export const dasRead = pacedReads(550);
