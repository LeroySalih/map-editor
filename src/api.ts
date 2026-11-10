// Client for the map server (server/): a signed-in person's own maps. Every call sends the DINO access token.
type Fetch = typeof fetch;

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code: string) { super(message); }
}
export interface MapSummary { id: string; title: string; version: number; updatedAt: string }
export interface MapRecord extends MapSummary { doc: unknown }
export interface Saved { id: string; version: number; updatedAt: string }

let baseOverride: string | undefined;
/** Point the client at a server by address. The browser leaves this alone (same origin, or VITE_API_URL); the MCP program sets it. */
export const setApiBase = (url: string): void => { baseOverride = url.replace(/\/+$/, ''); };
const base = (): string =>
  (baseOverride ?? ((import.meta as { env?: Record<string, string | undefined> }).env?.VITE_API_URL ?? '')).replace(/\/+$/, '') + '/api/v1';

async function call<T>(token: string, method: string, path: string, body?: unknown, f: Fetch = fetch): Promise<T> {
  let res: Response;
  try {
    res = await f(base() + path, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { throw new ApiError("Can't reach the map server. Check your network.", 0, 'offline'); }
  if (res.status === 204) return undefined as T;
  const j = (await res.json().catch(() => null)) as { error?: { code?: string; message?: string } } | null;
  if (!res.ok) {
    throw new ApiError(j?.error?.message ?? `The map server said ${res.status}.`, res.status, j?.error?.code ?? 'error');
  }
  return j as T;
}

export const listMaps = (token: string, f?: Fetch) => call<MapSummary[]>(token, 'GET', '/maps', undefined, f);
export const openMap = (token: string, id: string, f?: Fetch) => call<MapRecord>(token, 'GET', `/maps/${encodeURIComponent(id)}`, undefined, f);
export const createMap = (token: string, doc: unknown, f?: Fetch) => call<Saved>(token, 'POST', '/maps', { doc }, f);
/** `baseVersion` makes a stale save fail with code `conflict` instead of overwriting someone else's change. */
export const saveMap = (token: string, id: string, doc: unknown, baseVersion: number, f?: Fetch) =>
  call<Saved>(token, 'PUT', `/maps/${encodeURIComponent(id)}`, { doc, baseVersion }, f);
export const deleteMap = (token: string, id: string, f?: Fetch) => call<void>(token, 'DELETE', `/maps/${encodeURIComponent(id)}`, undefined, f);

/** A personal access token as listed: never the secret itself. */
export interface AccessToken { id: string; name: string; createdAt: string; expiresAt: string; lastUsedAt: string | null }
/** Returned once, when a token is made. */
export interface NewAccessToken { id: string; name: string; token: string; createdAt: string; expiresAt: string }
// Token management needs a real DINO sign-in token: the server refuses it for an access token.
export const listTokens = (token: string, f?: Fetch) => call<AccessToken[]>(token, 'GET', '/tokens', undefined, f);
export const createToken = (token: string, name: string, days: number, f?: Fetch) => call<NewAccessToken>(token, 'POST', '/tokens', { name, days }, f);
export const revokeToken = (token: string, id: string, f?: Fetch) => call<void>(token, 'DELETE', `/tokens/${encodeURIComponent(id)}`, undefined, f);
