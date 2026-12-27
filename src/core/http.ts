import { requestUrl, type RequestUrlParam, type RequestUrlResponse } from 'obsidian';
import { AppError, providerRecoveryMessage } from './errors';
import { TimeoutError } from './timeout';
export interface HttpRequestOptions {
  headers?: Readonly<Record<string, string>>;
  /** Timeout for this request. `0` disables it. */
  timeoutMs?: number;
}
export interface HttpRequestLogEntry { seq: number; url: string; method: 'GET' | 'POST' | 'BYTES'; }
const DEFAULT_TEXT_TIMEOUT_MS = 20_000;
const DEFAULT_BINARY_TIMEOUT_MS = 5 * 60 * 1000;
export interface HttpClient { getText(url: string, signal: AbortSignal, options?: HttpRequestOptions): Promise<{ status: number; text: string; headers: Record<string, string> }>; getJson<T>(url: string, signal: AbortSignal, options?: HttpRequestOptions): Promise<{ status: number; json: T; headers: Record<string, string> }>; postJson?<T>(url: string, body: unknown, signal: AbortSignal, options?: HttpRequestOptions): Promise<{ status: number; json: T; headers: Record<string, string> }>; getBytes?(url: string, signal: AbortSignal, options?: HttpRequestOptions): Promise<{ status: number; bytes: Uint8Array; headers: Record<string, string> }>; }
interface ProviderHttpPolicy { key: string; minIntervalMs: number; maxAttempts: number; }
const DEFAULT_POLICY: ProviderHttpPolicy = { key: 'default', minIntervalMs: 0, maxAttempts: 4 };
const PROVIDER_POLICIES: readonly { match: RegExp; policy: ProviderHttpPolicy }[] = [
  { match: /^https?:\/\/api\.alquran\.cloud(?:\/|$)/iu, policy: { key: 'alquran-cloud', minIntervalMs: 120, maxAttempts: 4 } },
]; function policyForUrl(url: string): ProviderHttpPolicy {
  return PROVIDER_POLICIES.find(item => item.match.test(url))?.policy ?? DEFAULT_POLICY;
} function providerLabelForUrl(url: string): string { try {
    const host = new URL(url).hostname.toLowerCase();
    if (host.endsWith('jsdelivr.net')) return 'jsDelivr';
    if (host.endsWith('githubusercontent.com')) return 'GitHub';
    if (host.endsWith('alquran.cloud')) return 'Al Quran Cloud';
    if (host.endsWith('ummahapi.com')) return 'UmmahAPI';
    if (host.endsWith('hadithapi.pages.dev')) return 'Hadith API (pages.dev)';
    if (host.endsWith('quranpedia.net')) return 'Quranpedia'; return host;
  } catch { return 'provider'; }
}
function normalizeHeaders(headers: Record<string, string> | undefined): Record<string, string> {
  if (!headers) return {};
  return Object.fromEntries(Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]));
}
function headerValue(headers: Record<string, string>, name: string): string | undefined { return headers[name.toLowerCase()]; }
function retryAfterMs(headers: Record<string, string>): number | undefined {
  const value = headerValue(headers, 'retry-after');
  if (!value) return undefined; const seconds = Number(value.trim());
  if (Number.isFinite(seconds) && seconds >= 0) return Math.min(300_000, Math.round(seconds * 1000));
  const date = Date.parse(value);
  return !Number.isNaN(date) ? Math.min(300_000, Math.max(0, date - Date.now())) : undefined;
} function isRetryableStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}
function backoffMs(attempt: number): number { return Math.min(8_000, 500 * 2 ** attempt); }
function sleep(ms: number, signal: AbortSignal): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  if (signal.aborted) return Promise.reject(new AppError('Operation cancelled.', 'cancelled'));
  return new Promise((resolve, reject) => { let settled = false;
    const done = (fn: () => void): void => { if (settled) return;
      settled = true; signal.removeEventListener('abort', onAbort); fn();
    }; const timer = window.setTimeout(() => done(resolve), ms);
    const onAbort = (): void => { window.clearTimeout(timer); done(() => reject(new AppError('Operation cancelled.', 'cancelled'))); };
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
/**
 * Race an underlying request (which requestUrl cannot abort) against the outer
 * signal and timeout. The abort listener and timer are always detached when the
 * race settles; late results or rejections from the request are ignored.
 */
function requestWithSignalAndTimeout<T>(request: Promise<T>, signal: AbortSignal, timeoutMs: number, timeoutMessage: string): Promise<T> {
  if (signal.aborted) {
    void request.catch(() => undefined);
    return Promise.reject(new AppError('Operation cancelled.', 'cancelled'));
  }
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    let timer: number | undefined;
    let onAbort: () => void = () => undefined;
    const cleanup = (): void => {
      if (timer !== undefined) { window.clearTimeout(timer); timer = undefined; }
      signal.removeEventListener('abort', onAbort);
    };
    const finish = (fn: () => void): void => { if (settled) return; settled = true; cleanup(); fn(); };
    onAbort = (): void => finish(() => reject(new AppError('Operation cancelled.', 'cancelled')));
    signal.addEventListener('abort', onAbort, { once: true });
    if (Number.isFinite(timeoutMs) && timeoutMs > 0) {
      timer = window.setTimeout(() => finish(() => reject(new TimeoutError(timeoutMessage))), timeoutMs);
    }
    request.then(
      value => finish(() => resolve(value)),
      error => finish(() => reject(error instanceof Error ? error : new Error(String(error)))),
    );
  });
} class RequestScheduler {
  private readonly tails = new Map<string, Promise<void>>();
  private readonly lastStart = new Map<string, number>();
  async run<T>(policy: ProviderHttpPolicy, signal: AbortSignal, task: () => Promise<T>): Promise<T> {
    if (policy.minIntervalMs <= 0) return task();
    const previous = this.tails.get(policy.key) ?? Promise.resolve();
    let resolveTail: (() => void) | undefined;
    const currentTail = new Promise<void>(resolve => { resolveTail = resolve; });
    this.tails.set(policy.key, currentTail);
    await previous.catch(() => undefined); try {
      const elapsed = Date.now() - (this.lastStart.get(policy.key) ?? 0);
      if (elapsed < policy.minIntervalMs) await sleep(policy.minIntervalMs - elapsed, signal);
      if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
      this.lastStart.set(policy.key, Date.now()); return await task();
    } finally { resolveTail?.();
      if (this.tails.get(policy.key) === currentTail) this.tails.delete(policy.key);
    }
  }
}
/** Thin Obsidian requestUrl adapter with retry, timeout, throttling, cancellation, and request logging. */
export class ObsidianHttpClient implements HttpClient {
  private readonly scheduler = new RequestScheduler();
  private readonly requestLog: HttpRequestLogEntry[] = [];
  private readonly maxRequestLog = 500; private nextRequestSeq = 0;
  getDebugRequestCount(): number { return this.nextRequestSeq; }
  getDebugRequestsSince(index: number): readonly HttpRequestLogEntry[] {
    return this.requestLog.filter(entry => entry.seq >= Math.max(0, index));
  }
  private recordRequest(url: string, method: HttpRequestLogEntry['method']): void {
    this.requestLog.push({ seq: this.nextRequestSeq++, url, method });
    if (this.requestLog.length > this.maxRequestLog) this.requestLog.splice(0, this.requestLog.length - this.maxRequestLog);
  }
  async getText(url: string, signal: AbortSignal, options?: HttpRequestOptions): Promise<{status:number;text:string;headers:Record<string,string>}> {
    if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
    this.recordRequest(url, 'GET'); const policy = policyForUrl(url);
    const result = await this.scheduler.run(policy, signal, () => this.performWithRetry(
      url, signal, policy, options?.headers, options?.timeoutMs ?? DEFAULT_TEXT_TIMEOUT_MS, response => response.text,
    ));
    return { status: result.status, text: result.value, headers: result.headers };
  }
  async getBytes(url: string, signal: AbortSignal, options?: HttpRequestOptions): Promise<{status:number;bytes:Uint8Array;headers:Record<string,string>}> {
    if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
    this.recordRequest(url, 'BYTES'); const policy = policyForUrl(url);
    const result = await this.scheduler.run(policy, signal, () => this.performWithRetry(
      url, signal, policy, options?.headers, options?.timeoutMs ?? DEFAULT_BINARY_TIMEOUT_MS,
      response => new Uint8Array(response.arrayBuffer),
    ));
    return { status: result.status, bytes: result.value, headers: result.headers };
  } private async performWithRetry<T>(
    url: string, signal: AbortSignal, policy: ProviderHttpPolicy,
    requestHeaders: Readonly<Record<string,string>> | undefined, timeoutMs: number,
    extract: (response: RequestUrlResponse) => T, method: 'GET' | 'POST' = 'GET', body?: string,
  ): Promise<{status:number;value:T;headers:Record<string,string>}> {
    let lastNetworkError: unknown;
    for (let attempt = 0; attempt < policy.maxAttempts; attempt++) {
      if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
      try { const params: RequestUrlParam = { url, method, throw: false,
          ...(body !== undefined ? { body, contentType: 'application/json' } : {}),
          ...(requestHeaders ? { headers: { ...requestHeaders } } : {}),
        };
        const response = await requestWithSignalAndTimeout(requestUrl(params), signal, timeoutMs, 'The request timed out.');
        const headers = normalizeHeaders(response.headers);
        if (response.status >= 200 && response.status < 400) {
          if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
          return { status: response.status, value: extract(response), headers };
        }
        if (!isRetryableStatus(response.status) || attempt >= policy.maxAttempts - 1) {
          const base=response.status === 429
            ? `Rate limited by ${providerLabelForUrl(url)} (${url}).`
            : `HTTP Code ${response.status} from ${providerLabelForUrl(url)} (${url}).`;
          const guide=response.status === 429 || response.status === 403 || response.status === 408 || response.status === 425 || response.status >= 500;
          const error = new AppError(guide ? providerRecoveryMessage(base) : base, 'http', response.status);
          if (response.status === 403 && response.text) error.responseBody = response.text.slice(0, 8000);
          throw error;
        } await sleep(retryAfterMs(headers) ?? backoffMs(attempt), signal);
      } catch (error) {
        if (error instanceof TimeoutError) throw new AppError(providerRecoveryMessage(error.message), 'timeout', undefined, { cause: error });
        if (error instanceof AppError) {
          if (error.kind === 'cancelled' || error.kind === 'timeout') throw error;
          if (error.kind === 'http' && !isRetryableStatus(error.status ?? 0)) throw error;
          if (error.kind === 'http' && attempt >= policy.maxAttempts - 1) throw error;
          if (error.kind === 'http') continue;
        } lastNetworkError = error;
        if (attempt >= policy.maxAttempts - 1) throw new AppError(providerRecoveryMessage(`Could not reach ${providerLabelForUrl(url)} (${url}).`), 'network', undefined, { cause: error });
        await sleep(backoffMs(attempt), signal);
      }
    }
    throw new AppError(providerRecoveryMessage(`Could not reach ${providerLabelForUrl(url)} (${url}).`), 'network', undefined, { cause: lastNetworkError });
  }
  async getJson<T>(url: string, signal: AbortSignal, options?: HttpRequestOptions) {
    const raw = await this.getText(url, signal, options);
    try { return { status: raw.status, json: JSON.parse(raw.text) as T, headers: raw.headers }; }
    catch (e) { throw new AppError(`Malformed JSON response from ${providerLabelForUrl(url)} (${url}).`, 'parse', raw.status, { cause: e }); }
  }
  async postJson<T>(url: string, body: unknown, signal: AbortSignal, options?: HttpRequestOptions) {
    if (signal.aborted) throw new AppError('Operation cancelled.', 'cancelled');
    this.recordRequest(url, 'POST'); const policy = policyForUrl(url);
    const result = await this.scheduler.run(policy, signal, () => this.performWithRetry(
      url, signal, policy, options?.headers, options?.timeoutMs ?? DEFAULT_TEXT_TIMEOUT_MS,
      response => response.text, 'POST', JSON.stringify(body),
    ));
    try { return { status: result.status, json: JSON.parse(result.value) as T, headers: result.headers }; }
    catch (e) { throw new AppError(`Malformed JSON response from ${providerLabelForUrl(url)} (${url}).`, 'parse', result.status, { cause: e }); }
  }
}
