"use client";

import { useEffect, useRef } from "react";

const arrived = (image: HTMLImageElement): Promise<void> =>
  image.complete
    ? Promise.resolve()
    : new Promise((resolve) => {
        image.addEventListener("load", () => resolve(), { once: true });
        image.addEventListener("error", () => resolve(), { once: true });
      });

/**
 * Opens the print dialog once, when the document is on the page and its pictures (the letterhead's
 * logo) have arrived — or after four seconds without them, rather than never. `title` becomes the
 * file name offered by "Save as PDF".
 */
export function usePrintOnce(isReady: boolean, title: string): void {
  const hasPrinted = useRef(false);

  useEffect(() => {
    if (isReady && title) document.title = title;
  }, [isReady, title]);

  useEffect(() => {
    if (!isReady || hasPrinted.current) return;
    let cancelled = false;
    const timers: number[] = [];
    const wait = (milliseconds: number) =>
      new Promise<void>((resolve) => {
        timers.push(window.setTimeout(resolve, milliseconds));
      });
    void (async () => {
      // One moment for the letterhead to be drawn, so its logo is among the pictures waited for.
      await wait(400);
      await Promise.race([Promise.all(Array.from(document.images, arrived)), wait(4000)]);
      if (cancelled) return;
      hasPrinted.current = true;
      window.print();
    })();
    return () => {
      cancelled = true;
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, [isReady]);
}
