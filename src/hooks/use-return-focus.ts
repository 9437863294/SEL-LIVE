'use client'

import { createContext, useContext, useState } from 'react'

/**
 * On where a module asks for it (Project Management, through its theme provider). Off anywhere else,
 * where closing a dialog does what it always has.
 */
export const ReturnFocusContext = createContext(false)

/** What had the focus. A menu's item is gone by the time a dialog closes: its menu's button stands in for it. */
function focusedNow(): Element | null {
  if (typeof document === 'undefined') return null
  const element = document.activeElement
  const menu = element?.closest('[role="menu"]')
  return (menu && document.getElementById(menu.getAttribute('aria-labelledby') ?? '')) || element
}

/**
 * Gives the focus back to what opened a dialog, once the dialog closes. Radix does so only for a
 * `DialogTrigger`; a dialog opened by state left the focus on the page itself, so the next Tab
 * started again at the top. Call it in a component that mounts when the dialog opens, and pass the
 * answer as the content's `onCloseAutoFocus`.
 */
export function useReturnFocus(onCloseAutoFocus?: (event: Event) => void) {
  const isOn = useContext(ReturnFocusContext)
  const [opener] = useState(focusedNow)
  return (event: Event) => {
    onCloseAutoFocus?.(event)
    if (!isOn || event.defaultPrevented) return
    if (!(opener instanceof HTMLElement) || !opener.isConnected || opener === document.body) return
    event.preventDefault()
    opener.focus({ preventScroll: true })
  }
}
