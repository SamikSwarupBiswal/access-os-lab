const configuredUrl = import.meta.env.VITE_API_URL as string | undefined;
const productionApiUrl = "https://access-os-lab-server-0ncv.onrender.com";

const defaultApiBaseUrl =
  configuredUrl?.replace(/\/$/, "") ??
  (import.meta.env.DEV ? "http://localhost:8080" : productionApiUrl);

let runtimeApiBaseUrl = defaultApiBaseUrl;

export function getApiBaseUrl(): string {
  return runtimeApiBaseUrl;
}

export function setApiBaseUrl(value?: string): void {
  runtimeApiBaseUrl = value?.replace(/\/$/, "") || defaultApiBaseUrl;
}

export function getRealtimeEndpoint(): { baseUrl: string; path: string } {
  const apiBaseUrl = getApiBaseUrl();
  const parsed = new URL(apiBaseUrl);
  if (parsed.pathname === "/api") {
    return { baseUrl: parsed.origin, path: "/api/socket.io" };
  }
  return { baseUrl: apiBaseUrl, path: "/socket.io" };
}

export const configurationError = null;

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
  const apiBaseUrl = getApiBaseUrl();
  if (!apiBaseUrl) throw new Error(configurationError ?? "API is not configured");
  const response = await fetch(`${apiBaseUrl}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      ...options.headers,
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    }
  });
  const body = (await response.json().catch(() => ({}))) as {
    error?: string;
  } & T;
  if (!response.ok) throw new Error(body.error ?? `Request failed (${response.status})`);
  return body;
}
