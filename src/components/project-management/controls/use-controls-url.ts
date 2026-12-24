"use client";

/**
 * A register's address: the filters it shows, the record that is open, and what the browser's Back
 * closes.
 *
 * The filters and the open record are in the query, so a dashboard figure opens the list it counted,
 * and a record can be linked to and survives a reload. Whatever opens over the page — a record, its
 * form, a photo — also gets a history entry of its own, because on a phone Back is how people close
 * things. Next.js watches `history.pushState` and `replaceState` and keeps `useSearchParams` in step
 * without asking the server.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { noteAddressChange } from "@/lib/navigation-history";
import type { ControlRegisterKey } from "@/lib/project-management-controls";
import {
  CONTROL_FILTER_PARAMS,
  controlFilterQuery,
  readControlFilters,
  type ControlFilters,
} from "@/lib/project-management-controls-register";

type QueryChanges = Readonly<Record<string, string | null>>;

/** What the current history entry was pushed for; nothing on one that a link or the app made. */
const currentLayer = (): string | undefined =>
  (window.history.state as { controlsLayer?: string } | null)?.controlsLayer;

function addressWith(changes: QueryChanges): string {
  const params = new URLSearchParams(window.location.search);
  for (const [key, value] of Object.entries(changes)) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  const query = params.toString();
  return `${window.location.pathname}${query ? `?${query}` : ""}`;
}

/** Changes the address in place, leaving no entry for Back to step through. */
function replaceQuery(changes: QueryChanges): void {
  const next = addressWith(changes);
  if (next === `${window.location.pathname}${window.location.search}`) return;
  const layer = currentLayer();
  window.history.replaceState(layer ? { controlsLayer: layer } : null, "", next);
  noteAddressChange();
}

/** The register's filters, kept in the address except for the search. */
export function useControlFilters(register: ControlRegisterKey): [ControlFilters, (next: ControlFilters) => void] {
  const params = useSearchParams();
  const address = CONTROL_FILTER_PARAMS.map((key) => params.get(key) ?? "").join("\n");
  const [state, setState] = useState(() => ({ address, filters: readControlFilters(params, register) }));

  if (state.address !== address) {
    // This page's own change coming back is on screen already; a link's, or Back's, is taken on.
    const query = controlFilterQuery(state.filters);
    const isOwn = CONTROL_FILTER_PARAMS.map((key) => query[key] ?? "").join("\n") === address;
    setState({ address, filters: isOwn ? state.filters : readControlFilters(params, register) });
  }

  const change = useCallback((filters: ControlFilters) => {
    setState((current) => ({ ...current, filters }));
    replaceQuery(controlFilterQuery(filters));
  }, []);
  return [state.filters, change];
}

/** The record the address opens (`?record=`), with opening, stepping to another and closing it. */
export function useOpenRecord() {
  const param = useSearchParams().get("record") ?? "";
  // Shown at once on a click; the address follows a moment later.
  const [state, setState] = useState({ param, recordId: param });
  if (state.param !== param) setState({ param, recordId: param });

  // Back and Forward change the record too; a page opened from here should return to this address.
  useEffect(() => noteAddressChange(), [param]);

  const open = useCallback((id: string) => {
    setState((current) => ({ ...current, recordId: id }));
    // A click on a row's link reaches the row as well.
    if (new URLSearchParams(window.location.search).get("record") === id) return;
    window.history.pushState({ controlsLayer: "record" }, "", addressWith({ record: id }));
  }, []);

  const step = useCallback((id: string) => {
    setState((current) => ({ ...current, recordId: id }));
    replaceQuery({ record: id });
  }, []);

  const close = useCallback(() => {
    setState((current) => ({ ...current, recordId: "" }));
    if (currentLayer() === "record") window.history.back();
    else replaceQuery({ record: null });
  }, []);

  return { recordId: state.recordId, open, step, close };
}

/** Whether the address asks for a new record (`?new=1`, from the dashboard). */
export const useAddRequest = (): boolean => useSearchParams().get("new") === "1";

/**
 * Lets Back close a layer opened over the page instead of leaving it.
 *
 * `onBack` closes the layer and returns true, or returns false to stay open (a form with something
 * typed in it asks first). Call the function this returns whenever the layer closes any other way,
 * so its history entry goes with it.
 */
export function useBackLayer(
  layer: string,
  isOpen: boolean,
  onBack: () => boolean,
  /** A query key that asked for this layer; it has been answered, so it leaves the address. */
  askedBy?: string,
): () => void {
  const handler = useRef(onBack);
  useEffect(() => {
    handler.current = onBack;
  });
  /** Set while the way back is this page's own doing. */
  const isLeaving = useRef(false);

  useEffect(() => {
    if (!isOpen) return;
    isLeaving.current = false;
    if (askedBy) replaceQuery({ [askedBy]: null });
    const mark = () => window.history.pushState({ controlsLayer: layer }, "");
    if (currentLayer() !== layer) mark();
    const onPopState = () => {
      if (isLeaving.current || currentLayer() === layer) return;
      if (!handler.current()) mark();
    };
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [askedBy, isOpen, layer]);

  return useCallback(() => {
    if (currentLayer() !== layer) return;
    isLeaving.current = true;
    window.history.back();
  }, [layer]);
}
