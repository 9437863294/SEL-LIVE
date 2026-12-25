/**
 * How much is measured, as Settings says. Kept on `globalThis`, because Next bundles the
 * instrumentation file and each route on its own: a plain module variable would be a different one
 * in each. Whoever reads the settings puts them here; the tracker only looks.
 */

export interface TelemetrySettings {
  /** Page speed: per cent of browser sessions that measure it. 0 turns it off. */
  browserPercent: number;
  /** Request traces: per cent of ordinary requests kept. Slow and failed ones are kept besides. */
  tracePercent: number;
  /** From how many milliseconds a request counts as slow. */
  slowMs: number;
}
export const DEFAULT_TELEMETRY: TelemetrySettings = { browserPercent: 100, tracePercent: 2, slowMs: 3000 };

const KEY = Symbol.for('sel.monitoring.telemetry');
const holder = globalThis as { [KEY]?: { settings: TelemetrySettings; at: number } };
export const telemetryNow = (): TelemetrySettings => holder[KEY]?.settings ?? DEFAULT_TELEMETRY;
export const telemetryAge = (now: number): number => now - (holder[KEY]?.at ?? 0);
export const setTelemetry = (settings: TelemetrySettings, now: number): void => {
  holder[KEY] = { settings, at: now };
};
