export interface RequestWindow {
  allowed: boolean;
  retryAfterMs: number;
  expiresAt: number | null;
}

export function evaluateRequestWindow(
  now: number,
  lastRequestedAt: number | null,
  cooldownMs = 60_000
): RequestWindow {
  if (lastRequestedAt === null) {
    return { allowed: true, retryAfterMs: 0, expiresAt: now + cooldownMs };
  }
  const remaining = cooldownMs - (now - lastRequestedAt);
  if (remaining > 0) {
    return {
      allowed: false,
      retryAfterMs: remaining,
      expiresAt: lastRequestedAt + cooldownMs
    };
  }
  return { allowed: true, retryAfterMs: 0, expiresAt: now + cooldownMs };
}
