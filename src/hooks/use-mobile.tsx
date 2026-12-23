
"use client"

import * as React from "react"

const MOBILE_BREAKPOINT = 768

function subscribe(onChange: () => void) {
  const mql = window.matchMedia(`(max-width: ${MOBILE_BREAKPOINT - 1}px)`)
  mql.addEventListener("change", onChange)
  return () => mql.removeEventListener("change", onChange)
}

const isMobileNow = () => window.innerWidth < MOBILE_BREAKPOINT

/** False on the server and while hydrating, where the width is not known; the real answer after. */
export function useIsMobile() {
  return React.useSyncExternalStore(subscribe, isMobileNow, () => false)
}
