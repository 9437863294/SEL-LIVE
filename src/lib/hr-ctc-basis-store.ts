import { useSyncExternalStore } from 'react';
import { hrCtcBasis, type HrCtcBasis } from './hr-ctc';

/**
 * The CTC basis the browser is showing (HR Settings › Compensation › CTC basis).
 *
 * HR screens load their settings through `useHrConfig`, one copy per screen, and a CTC figure sits
 * in tables, glance rows and notification text many levels below. Rather than hand the basis down
 * through every one of them, `loadHrSettings` publishes it here and any component reads it with
 * `useHrCtcBasis()`. The last choice is remembered on this device so a page does not first flash
 * annual figures and then switch while the settings load.
 */

const STORAGE_KEY = 'sel.hr.ctcBasis';
const listeners = new Set<() => void>();
let current: HrCtcBasis | null = null;

function readRemembered(): HrCtcBasis {
  if (typeof window === 'undefined') return 'annual';
  try {
    return hrCtcBasis(window.localStorage.getItem(STORAGE_KEY));
  } catch {
    return 'annual';
  }
}

/** The basis in force now, outside React (notification and history text). */
export function currentHrCtcBasis(): HrCtcBasis {
  if (current === null) current = readRemembered();
  return current;
}

/** Called with the saved setting whenever HR settings load or are saved. */
export function publishHrCtcBasis(value: unknown): void {
  const basis = hrCtcBasis(value);
  if (typeof window !== 'undefined') {
    try {
      window.localStorage.setItem(STORAGE_KEY, basis);
    } catch {
      // Private mode or a full quota: the choice simply is not remembered on this device.
    }
  }
  if (basis === currentHrCtcBasis()) return;
  current = basis;
  listeners.forEach(listener => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The CTC basis, re-rendering the caller when HR Settings change it. */
export function useHrCtcBasis(): HrCtcBasis {
  return useSyncExternalStore(subscribe, currentHrCtcBasis, () => 'annual');
}
