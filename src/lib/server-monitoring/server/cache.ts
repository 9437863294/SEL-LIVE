import 'server-only';

/** Answers kept for a moment. Whoever asks the same thing meanwhile gets the same answer. */
export class ShortCache<T> {
  private held = new Map<string, { until: number; value: Promise<T> }>();
  private ttl: number;
  private max: number;
  constructor(ttl: number, max = 100) {
    this.ttl = ttl;
    this.max = max;
  }
  get(key: string, make: () => Promise<T>): Promise<T> {
    const now = Date.now();
    const known = this.held.get(key);
    if (known && known.until > now) return known.value;
    const value = make();
    this.held.delete(key);
    if (this.held.size >= this.max) this.held.delete(this.held.keys().next().value!);
    // While it is being made it does not run out; its time starts when it is there.
    const entry = { until: Infinity, value };
    this.held.set(key, entry);
    value.then(
      () => {
        entry.until = Date.now() + this.ttl;
      },
      () => {
        if (this.held.get(key) === entry) this.held.delete(key);
      },
    );
    return value;
  }
  clear(): void {
    this.held.clear();
  }
}
