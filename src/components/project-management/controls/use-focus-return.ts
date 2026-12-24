"use client";

/**
 * Where the focus goes when a dialog closes. One opened without a trigger of its own leaves it on
 * the page's body, and somebody working by keyboard has to start again from the top.
 */

import { useCallback, useEffect, useRef } from "react";

const FOCUSABLE = "a[href], button:not([disabled]), [tabindex='0']";
/** A dialog fades out before it lets go of the focus, so it is looked for more than once. */
const LOOK_EVERY_MS = 40;
const LOOKS = 15;

const focusableIn = (element: Element | null): HTMLElement | null =>
  element?.matches(FOCUSABLE) ? (element as HTMLElement) : (element?.querySelector<HTMLElement>(FOCUSABLE) ?? null);

/**
 * Call the function this returns as the dialog is being opened. What has the focus then — or the
 * element given — gets it back once `isOpen` is over, unless something else has taken it. When it
 * has gone by then, as the row of an issue that was closed goes from the open ones, what stood
 * beside it gets it instead.
 */
export function useFocusReturn(isOpen: boolean): (from?: HTMLElement | null) => void {
  const places = useRef<HTMLElement[]>([]);
  const timer = useRef(0);

  useEffect(() => {
    if (!isOpen) return;
    window.clearInterval(timer.current);
    return () => {
      let looks = 0;
      timer.current = window.setInterval(() => {
        looks += 1;
        const isFree = !document.activeElement || document.activeElement === document.body;
        if (isFree) places.current.find((place) => place.isConnected)?.focus({ preventScroll: true });
        if (isFree || looks === LOOKS) window.clearInterval(timer.current);
      }, LOOK_EVERY_MS);
    };
  }, [isOpen]);

  return useCallback((from?: HTMLElement | null) => {
    const active = from ?? document.activeElement;
    if (!(active instanceof HTMLElement) || active === document.body) {
      places.current = [];
      return;
    }
    const row = active.closest("tr") ?? active;
    places.current = [active, focusableIn(row.nextElementSibling), focusableIn(row.previousElementSibling)].filter(
      (place) => place !== null,
    );
  }, []);
}
