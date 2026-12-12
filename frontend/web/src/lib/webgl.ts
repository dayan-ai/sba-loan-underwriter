"use client";

/*
 * True once WebGL is confirmed usable in this browser. Some corporate/locked-
 * down desktops disable it entirely -- this is what lets AbstractBackground
 * fall back to a plain CSS gradient instead of a blank canvas or a thrown
 * error.
 *
 * Built on useSyncExternalStore, not useState+useEffect: WebGL support is a
 * genuinely external fact (a browser capability, not anything derived from
 * props/state) that never changes after the page loads, which is exactly the
 * "force update / external sync" case this project's own
 * react-hooks/set-state-in-effect rule flags a plain effect for and
 * recommends useSyncExternalStore for instead (verified against the rule's
 * own source, not guessed). `subscribe` is a deliberate no-op -- there is
 * nothing to subscribe to, only a value to read once, safely, after
 * hydration (getServerSnapshot returns false, so the static-export prerender
 * and the first client render agree before this resolves).
 */
import { useSyncExternalStore } from "react";

function subscribe() {
  return () => {};
}

let cached: boolean | null = null;
function detectWebgl(): boolean {
  if (cached !== null) return cached;
  try {
    const canvas = document.createElement("canvas");
    const gl = canvas.getContext("webgl2") || canvas.getContext("webgl") || canvas.getContext("experimental-webgl");
    cached = !!gl;
  } catch {
    cached = false;
  }
  return cached;
}

const getServerSnapshot = () => false;

export function useWebglSupported(): boolean {
  return useSyncExternalStore(subscribe, detectWebgl, getServerSnapshot);
}
