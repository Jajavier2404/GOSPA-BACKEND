interface Attempt {
  count: number;
  firstAttemptAt: number;
}

const MAX_TRACKED_CLIENTS = 10_000;

/**
 * Rate limits administrator sign-in attempts per client. It is intentionally
 * in memory: a deployment with more than one API instance needs a shared
 * store, which is called out in the README.
 */
export class LoginThrottle {
  private readonly attempts = new Map<string, Attempt>();
  private readonly windowMs: number;
  private readonly maxAttempts: number;

  constructor(windowMs = 15 * 60 * 1000, maxAttempts = 5) {
    this.windowMs = windowMs;
    this.maxAttempts = maxAttempts;
  }

  /** Returns the seconds to wait when the client is blocked, otherwise undefined. */
  retryAfterSeconds(clientKey: string, now = Date.now()): number | undefined {
    const current = this.attempts.get(clientKey);
    if (!current) return undefined;
    if (now - current.firstAttemptAt >= this.windowMs) return undefined;
    if (current.count < this.maxAttempts) return undefined;
    return Math.ceil((this.windowMs - (now - current.firstAttemptAt)) / 1000);
  }

  recordFailure(clientKey: string, now = Date.now()): void {
    const current = this.attempts.get(clientKey);
    const attempt = current && now - current.firstAttemptAt < this.windowMs
      ? current
      : { count: 0, firstAttemptAt: now };
    attempt.count += 1;
    this.attempts.set(clientKey, attempt);
    this.prune(now);
  }

  reset(clientKey: string): void {
    this.attempts.delete(clientKey);
  }

  private prune(now: number): void {
    for (const [clientKey, attempt] of this.attempts) {
      if (now - attempt.firstAttemptAt >= this.windowMs) this.attempts.delete(clientKey);
    }
    while (this.attempts.size > MAX_TRACKED_CLIENTS) {
      const oldest = this.attempts.keys().next().value;
      if (!oldest) break;
      this.attempts.delete(oldest);
    }
  }
}
