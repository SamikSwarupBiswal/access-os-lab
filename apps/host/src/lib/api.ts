const configuredUrl = import.meta.env.VITE_API_URL as string | undefined;

export const apiBaseUrl =
  configuredUrl?.replace(/\/$/, "") ??
  (import.meta.env.DEV ? "http://localhost:8080" : "");

export const configurationError = apiBaseUrl
  ? null
  : "VITE_API_URL is not configured for this professor build.";

export async function apiFetch<T>(
  path: string,
  options: RequestInit = {},
  token?: string | null
): Promise<T> {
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
