/*
 * One shared surface style for every panel/card in the app (the login form,
 * the upload/status/result/trial/error panels) -- Tailwind polish pass:
 * a single "glass card" language instead of each screen inventing its own,
 * now that AbstractBackground shows through behind all of them.
 */
export const GLASS_CARD =
  "rounded-2xl border border-white/10 bg-white/[0.05] p-6 shadow-2xl shadow-black/50 backdrop-blur-md sm:p-8";
