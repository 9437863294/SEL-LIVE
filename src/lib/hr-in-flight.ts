/**
 * One run at a time per identical call.
 *
 * A double click, a second Enter or a retry fired before the first answer is back used to run a
 * write twice: two requirements, two candidates, two offers — or an approval recorded twice, moving
 * the chain two stages on. Wrapped with this, a call made with the same arguments while an identical
 * one is still running gets that run's result instead of starting another. Different arguments run
 * as usual, and once a run settles the next identical call runs afresh.
 *
 * Dependency-free, so `tests/hr-in-flight.test.mjs` runs it directly.
 */
export function guardInFlight<A extends unknown[], R>(
  name: string,
  run: (...args: A) => Promise<R>,
  inFlight: Map<string, Promise<unknown>> = SHARED,
): (...args: A) => Promise<R> {
  return (...args: A) => {
    let key: string;
    try {
      key = `${name}:${JSON.stringify(args, (_key, value) => (typeof value === 'function' ? undefined : value))}`;
    } catch {
      // Arguments that cannot be keyed (a cycle) are simply run.
      return run(...args);
    }
    const running = inFlight.get(key) as Promise<R> | undefined;
    if (running) return running;
    const promise = run(...args).finally(() => inFlight.delete(key));
    inFlight.set(key, promise);
    return promise;
  };
}

const SHARED = new Map<string, Promise<unknown>>();
