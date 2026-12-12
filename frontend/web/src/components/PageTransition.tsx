"use client";

/*
 * Entrance transition on route change, keyed by pathname -- deliberately NOT
 * AnimatePresence (see the 3D/motion pass notes and
 * src/app/page.tsx's own notes): AnimatePresence's exit detection for a
 * single motion.div whose key changes is broken in this exact React 19.2.8 +
 * framer-motion + Next.js 16 static-export combination, verified with a
 * minimal isolated repro that hung identically in a real production build.
 * A route change already swaps `children` outright (Next's own router does
 * the unmount, not framer-motion), so an exit animation was never load-
 * bearing here the way it was for the in-page view switch -- the entrance
 * fade alone still reads as a real transition between /login and /.
 */
import { motion } from "framer-motion";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

export function PageTransition({ children }: { children: ReactNode }) {
  const pathname = usePathname();

  return (
    <motion.div
      key={pathname}
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.25, ease: "easeOut" }}
      className="flex flex-1 flex-col"
    >
      {children}
    </motion.div>
  );
}
