/**
 * Per-user throttle. Vision calls cost real money and a bot that goes viral goes
 * viral all at once, so this is in place from the first commit rather than added
 * after the first surprising bill. In-memory only — swap for Redis when you run
 * more than one process.
 */
const WINDOW_MS = 60_000;
const MAX_PER_WINDOW = 5;

const hits = new Map<number, number[]>();

export function checkRateLimit(userId: number): { allowed: boolean; retryAfter: number } {
  const now = Date.now();
  const recent = (hits.get(userId) ?? []).filter((time) => now - time < WINDOW_MS);

  if (recent.length >= MAX_PER_WINDOW) {
    const oldest = recent[0]!;
    return { allowed: false, retryAfter: Math.ceil((WINDOW_MS - (now - oldest)) / 1000) };
  }

  recent.push(now);
  hits.set(userId, recent);
  return { allowed: true, retryAfter: 0 };
}

// Keep the map from growing without bound in a long-running process.
setInterval(() => {
  const now = Date.now();
  for (const [userId, times] of hits) {
    if (times.every((time) => now - time >= WINDOW_MS)) hits.delete(userId);
  }
}, WINDOW_MS).unref();
