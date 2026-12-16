/**
 * Firestore rejects `undefined` anywhere in a document — top level, nested, or inside an array — and
 * neither `src/lib/firebase.ts` nor the Admin SDK turns on `ignoreUndefinedProperties`. Forms build
 * their payloads as `field: value || undefined`, so one blank optional field fails the whole write
 * with "Unsupported field value: undefined".
 *
 * This drops those values, deeply. Only plain objects and arrays are walked: sentinels
 * (`serverTimestamp()`, `arrayUnion()`, `deleteField()`), Timestamps, references and every other
 * class instance pass through untouched. An `undefined` array item is dropped rather than turned
 * into `null`, because the arrays written here are id lists, where a `null` would be a phantom
 * member.
 *
 * Imports nothing, so it runs under `node --test` and on either SDK.
 */
export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.filter((item) => item !== undefined).map((item) => stripUndefined(item)) as T;
  }
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      if (item !== undefined) out[key] = stripUndefined(item);
    }
    return out as T;
  }
  return value;
}
