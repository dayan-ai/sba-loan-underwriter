/*
 * Build-time switch for the static PUBLIC DEMO (docs/DEMO.md). `npm run
 * build:demo` sets NEXT_PUBLIC_DEMO_MODE=1, which Next.js inlines into the
 * client bundle at build time; a normal `npm run build` leaves it unset, so
 * every demo branch is dead and the real API client runs unchanged.
 */
export const DEMO_MODE = process.env.NEXT_PUBLIC_DEMO_MODE === "1";
