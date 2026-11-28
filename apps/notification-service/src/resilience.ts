import { config } from './config.js';

// Hardened mode only (specs/13-notifications.md, section 11).

export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Exponential backoff with jitter: base * 2^(attempt-1), times a random factor between 0.5 and 1.5.
export function backoffMs(attempt: number): number {
  return config.backoffBaseMs * Math.pow(2, attempt - 1) * (0.5 + Math.random());
}

// Token bucket with a burst of one: at most `ratePerSecond` sends per second, evenly spaced, also when a backlog drains.
export class TokenBucket {
  private nextAt = 0;
  private readonly spacingMs = 1000 / config.ratePerSecond;

  // The next slot starts from the moment of the previous send, not from the planned slot, so timer jitter never
  // lets two sends land closer together than the spacing.
  async take(): Promise<void> {
    const wait = this.nextAt - Date.now();
    if (wait > 0) await sleep(wait);
    this.nextAt = Date.now() + this.spacingMs;
  }
}

export type BreakerState = 'closed' | 'open' | 'halfopen';

// Opens after `breakerThreshold` failed attempts in a row. While open, nothing is sent. After the cooldown it half-opens:
// the next attempt is the probe, one success closes it again, one failure opens it again.
export class Breaker {
  state: BreakerState = 'closed';
  private consecutiveFailures = 0;

  success(): void {
    this.state = 'closed';
    this.consecutiveFailures = 0;
  }

  // Returns true when this failure opened the breaker.
  failure(): boolean {
    this.consecutiveFailures += 1;
    if (this.state === 'halfopen' || this.consecutiveFailures >= config.breakerThreshold) {
      this.state = 'open';
      return true;
    }
    return false;
  }
}
