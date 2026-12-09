/**
 * Minimal stand-in for Obsidian's `requestUrl` so the plugin's real HTTP
 * client, providers, parsers, and formatters can run under plain Node.
 *
 * Only the members the plugin actually touches are implemented. `window` is
 * aliased to `globalThis` because `src/core/http.ts` schedules its retry sleeps
 * with `window.setTimeout`.
 */
(globalThis as unknown as { window?: unknown }).window ??= globalThis;

export interface RequestUrlParam {
  url: string;
  method?: string;
  body?: string;
  contentType?: string;
  headers?: Record<string, string>;
  throw?: boolean;
}

export interface RequestUrlResponse {
  status: number;
  text: string;
  headers: Record<string, string>;
  arrayBuffer: ArrayBuffer;
}

export async function requestUrl(params: RequestUrlParam): Promise<RequestUrlResponse> {
  const response = await fetch(params.url, {
    method: params.method ?? 'GET',
    ...(params.body !== undefined ? { body: params.body } : {}),
    ...(params.headers ? { headers: params.headers } : {}),
  });
  const bytes = await response.arrayBuffer();
  const headers: Record<string, string> = {};
  response.headers.forEach((value, key) => { headers[key] = value; });
  return {
    status: response.status,
    headers,
    text: new TextDecoder().decode(bytes),
    arrayBuffer: bytes,
  };
}
