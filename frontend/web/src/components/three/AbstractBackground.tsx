"use client";

/*
 * Site-wide animated backdrop, mounted once in the root layout. Loaded via
 * next/dynamic with ssr: false (per the plan) so `three`/R3F never reach the
 * server-rendered/prerendered HTML and never block the main thread on first
 * paint -- Scene.tsx's whole module downloads and mounts only after this
 * component decides it's actually wanted.
 *
 * That decision has two independent gates, both required:
 *   - WebGL must actually work (useWebglSupported) -- some corporate/locked-
 *     down desktops disable it entirely, and this is a real underwriting
 *     tool, not a portfolio piece; it has to render for those users too.
 *   - The visitor must not have asked their OS for reduced motion
 *     (framer-motion's useReducedMotion(), the same check PageTransition.tsx
 *     and MotionConfig use, so "reduced motion" means the same thing
 *     everywhere in this app, not three slightly different checks).
 * Either gate failing falls back to the exact same static gradient wash --
 * deliberately one fallback for both cases, not two, so there is only one
 * "plain background" code path to keep looking right.
 *
 * Both hooks default to their safe/off state (no WebGL yet confirmed, motion
 * not yet known) until their effects run client-side, so the very first paint
 * -- including the static-export prerender, where neither hook's effect has
 * ever run -- always shows the plain gradient. It upgrades to the animated
 * scene a moment later if eligible; nothing ever flashes an empty canvas.
 */
import dynamic from "next/dynamic";
import { useReducedMotion } from "framer-motion";
import { useWebglSupported } from "@/lib/webgl";

const Scene = dynamic(() => import("./Scene"), { ssr: false });

function StaticGradient() {
  return (
    <div
      aria-hidden
      className="absolute inset-0 bg-[radial-gradient(ellipse_80%_60%_at_50%_-10%,rgba(56,189,248,0.18),transparent),radial-gradient(ellipse_60%_50%_at_100%_100%,rgba(99,102,241,0.14),transparent)]"
    />
  );
}

export function AbstractBackground() {
  const webglSupported = useWebglSupported();
  const reducedMotion = useReducedMotion();
  const showScene = webglSupported && !reducedMotion;

  return (
    <div aria-hidden className="fixed inset-0 -z-10 overflow-hidden bg-slate-950">
      {showScene ? <Scene /> : <StaticGradient />}
    </div>
  );
}
