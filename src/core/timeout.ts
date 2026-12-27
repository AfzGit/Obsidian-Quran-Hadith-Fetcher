import { AppError } from './errors'; export class TimeoutError extends Error {
  constructor(message: string) { super(message); this.name = 'TimeoutError'; }
}
export function withAbort<T>(promise: Promise<T>, signal: AbortSignal, message = 'Operation cancelled.'): Promise<T> {
  if (signal.aborted) {
    // The caller already gave up; still observe the input promise so a later
    // rejection cannot surface as an unhandled rejection.
    void promise.catch(() => undefined);
    return Promise.reject(new AppError(message, 'cancelled'));
  }
  return new Promise<T>((resolve, reject) => { let settled = false;
    const finish = (fn: () => void): void => { if (settled) return;
      settled = true; signal.removeEventListener('abort', onAbort); fn();
    };
    const onAbort = (): void => finish(() => reject(new AppError(message, 'cancelled')));
    signal.addEventListener('abort', onAbort, { once: true }); promise.then(
      value => finish(() => resolve(value)),
      error => finish(() => reject(error instanceof Error ? error : new Error(String(error)))),
    );
  });
}
export function withTimeout<T>(promise: Promise<T>, timeoutMs: number, message = 'The request timed out.'): Promise<T> {
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) return promise;
  return new Promise<T>((resolve, reject) => { let settled = false;
    const timer = window.setTimeout(() => { if (settled) return; settled = true;
      reject(new TimeoutError(message));
    }, timeoutMs); promise.then(
      value => { if (settled) return; settled = true; window.clearTimeout(timer); resolve(value); },
      error => { if (settled) return; settled = true; window.clearTimeout(timer); reject(error instanceof Error ? error : new Error(String(error))); },
    );
  });
}
