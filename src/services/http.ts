export class ApiError extends Error {
  constructor(message: string, public status = 500, public code = 'Error') {
    super(message);
    this.name = status === 409 ? 'ConflictError' : 'ApiError';
  }
}

let dataChannel: BroadcastChannel | null = null;
export function notifyDataChanged(): void {
  try { window.dispatchEvent(new CustomEvent('mindora-data-changed')); } catch { /* non-browser runtime */ }
  try {
    if (!dataChannel && typeof BroadcastChannel !== 'undefined') dataChannel = new BroadcastChannel('mindora-data');
    dataChannel?.postMessage({ at: Date.now() });
  } catch { /* BroadcastChannel unavailable */ }
}

// ---- Desktop (Tauri) connection -------------------------------------------------
// In the browser build the API is same-origin (`/api`, proxied by Vite in dev).
// In the Tauri desktop build the shell spawns the Node sidecar on an ephemeral
// loopback port and hands this module `{ baseUrl, sessionToken }` in memory
// only (never localStorage). Every request goes through here so the token is
// attached centrally; no other module performs ad-hoc fetches to the backend.
let desktopBaseUrl = '';
let desktopToken = '';
let desktopInitPromise: Promise<boolean> | null = null;

export interface DesktopConnection { baseUrl: string; sessionToken: string }

export function configureDesktopConnection(connection: DesktopConnection): void {
  desktopBaseUrl = connection.baseUrl.replace(/\/$/, '');
  desktopToken = connection.sessionToken;
}

export function isDesktopMode(): boolean {
  return desktopBaseUrl.length > 0;
}

export function getDesktopBaseUrl(): string {
  return desktopBaseUrl;
}

export function desktopHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers(extra);
  if (desktopToken && !headers.has('x-mindora-token')) headers.set('x-mindora-token', desktopToken);
  return headers;
}

/** Absolute API URL for a `/api/...` path (used for <img>/<a> asset loads). */
export function apiUrl(path: string): string {
  const clean = path.startsWith('/') ? path : `/${path}`;
  return desktopBaseUrl ? `${desktopBaseUrl}${clean}` : clean;
}

/** Resolve a stored `/api/...` asset URL for display in desktop mode. */
export function resolveAssetUrl(url: string | null | undefined): string {
  if (!url) return '';
  if (/^(https?:|data:|blob:)/i.test(url)) return url;
  if (!desktopBaseUrl || !url.startsWith('/api/')) return url;
  const separator = url.includes('?') ? '&' : '?';
  return `${desktopBaseUrl}${url}${separator}mindora_token=${encodeURIComponent(desktopToken)}`;
}

/**
 * Markdown written by the editor stores attachment URLs relative (`/api/...`)
 * so documents stay portable between browser and desktop. In desktop mode the
 * editor needs absolute URLs to load media from the sidecar; these helpers
 * convert at the display/storage boundary and are no-ops on the web.
 */
export function toDisplayAssets(markdown: string): string {
  if (!desktopBaseUrl) return markdown;
  return markdown.replace(/\((\/api\/[^)\s]+)\)/g, (_match, url: string) => `(${resolveAssetUrl(url)})`);
}

export function toStorageAssets(markdown: string): string {
  if (!desktopBaseUrl) return markdown;
  const escaped = desktopBaseUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return markdown
    .replace(new RegExp(`\\(${escaped}(/api/[^)\\s]+)\\)`, 'g'), (_match, url: string) => `(${url.split(/[?#]/)[0]})`);
}

function inTauri(): boolean {
  try {
    const w = window as unknown as Record<string, unknown>;
    return Boolean(w.__TAURI_INTERNALS__ || w.__TAURI__);
  } catch { return false; }
}

/**
 * When running inside Tauri, ask the shell for the sidecar connection
 * (baseUrl + per-launch token) via the restricted `backend_connection`
 * command and configure every API call to use it. In the browser this is a
 * no-op and the existing Vite-proxy / same-origin workflow is preserved.
 * Retries briefly while the backend finishes starting; never blocks the web app.
 */
export function initDesktopConnection(): Promise<boolean> {
  if (desktopInitPromise) return desktopInitPromise;
  desktopInitPromise = (async () => {
    if (!inTauri()) return false;
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      const deadline = Date.now() + 30_000;
      let lastError = '';
      while (Date.now() < deadline) {
        try {
          const connection = await invoke<DesktopConnection>('backend_connection');
          if (connection?.baseUrl && connection?.sessionToken) {
            configureDesktopConnection(connection);
            return true;
          }
          lastError = 'Backend connection not ready';
        } catch (error) {
          lastError = error instanceof Error ? error.message : String(error);
        }
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      console.error('Mindora desktop backend did not become ready:', lastError);
      return false;
    } catch {
      return false;
    }
  })();
  return desktopInitPromise;
}

/** Re-fetch the shell connection after a backend restart (new port/token). */
export function refreshDesktopConnection(): Promise<boolean> {
  desktopBaseUrl = '';
  desktopToken = '';
  desktopInitPromise = null;
  return initDesktopConnection();
}

/** Fetch through the central client configuration (base URL + token). */
export function apiFetch(path: string, options: RequestInit = {}): Promise<Response> {
  const url = path.startsWith('http') ? path : apiUrl(path.startsWith('/api') ? path : `/api${path.startsWith('/') ? path : `/${path}`}`);
  return fetch(url, { ...options, headers: desktopHeaders(options.headers) });
}

/** Download a backend file (backup/csv/vault) through the authenticated client. */
export async function downloadViaApi(path: string, fileName: string): Promise<void> {
  const response = await apiFetch(path);
  if (!response.ok) throw new ApiError(`Download failed (${response.status})`, response.status, 'DownloadError');
  const blob = await response.blob();
  const href = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = href;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(href), 4000);
}

export async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = desktopHeaders(options.headers);
  if (options.body && !(options.body instanceof FormData) && !(options.body instanceof Blob) && typeof options.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  let response: Response;
  try {
    response = await fetch(apiUrl(`/api${path}`), { ...options, headers });
  } catch (error) {
    throw new ApiError(error instanceof Error ? error.message : 'Network error', 0, 'NetworkError');
  }
  if (!response.ok) {
    let message = `Request failed (${response.status})`;
    let code = 'Error';
    try { const error = await response.json() as { error?: string; code?: string }; message = error.error || message; code = error.code || code; } catch { /* plain error */ }
    throw new ApiError(message, response.status, code);
  }
  const method = (options.method || 'GET').toUpperCase();
  if (method !== 'GET' && method !== 'HEAD') notifyDataChanged();
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}
