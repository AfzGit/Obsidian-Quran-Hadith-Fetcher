import { AppError } from './errors';

export class TimeoutError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TimeoutError';
  }
}

/**
 * Reject as soon as `signal` aborts, without cancelling the underlying promise.
 * Obsidian's `requestUrl` cannot be aborted, so this is the only way to make a
 * user cancellation take effect while the request is in flight. The abandoned
 * promise is observed so a later rejection cannot become unhandled.
 */
export function withAbort<T>(promise: Promise<T>, signal: AbortSignal, message = 'Operation cancelled.'): Promise<T> {
  if (signal.aborted) return Promise.reject(new AppError(message, 'cancelled'));
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void): void => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      fn();
    };
    const onAbort = (): void => finish(() => reject(new AppError(message, 'cancelled')));
    signal.addEventListener('abort', onAbort, { once: true });
    promise.then(
      value => finish(() => resolve(value)),
      error => finish(() => reject(error instanceof Error ? error : new Error(String(error)))),
    );
    // If the caller already rejected via abort, keep observing the original
    // promise so its eventual rejection does not surface as unhandled.
    promise.catch(() => undefined);
  });
}

/**
 * Reject a promise after `timeoutMs` unless it settles first. The underlying
 * operation may continue, but UI code stops waiting for it.
 */
export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message = 'The request timed out.'): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new TimeoutError(message));
    }, timeoutMs);
    promise.then(
      value => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        resolve(value);
      },
      error => {
        if (settled) return;
        settled = true;
        window.clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}
