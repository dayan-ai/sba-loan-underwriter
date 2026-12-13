"use client";

import { useEffect, useRef, type RefObject } from "react";

/** Marks the heading that receives focus when its view appears (see useFocusOnViewChange). */
export const VIEW_HEADING_ATTR = "data-view-heading";

/*
 * When the flow switches views (upload -> processing -> result -> error ...),
 * the old panel unmounts and with it whatever had keyboard focus, which drops
 * keyboard and screen-reader users back at the top of the document. This
 * moves focus to the new panel's heading (rendered with tabIndex={-1} and
 * the VIEW_HEADING_ATTR attribute) so the change is announced and Tab
 * continues from the new content. It does nothing on the first render, so
 * loading the page does not steal focus.
 */
export function useFocusOnViewChange(viewKey: string, containerRef: RefObject<HTMLElement | null>): void {
  const previousKey = useRef(viewKey);

  useEffect(() => {
    if (previousKey.current === viewKey) return;
    previousKey.current = viewKey;
    containerRef.current?.querySelector<HTMLElement>(`[${VIEW_HEADING_ATTR}]`)?.focus();
  }, [viewKey, containerRef]);
}
