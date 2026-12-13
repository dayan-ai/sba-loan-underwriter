import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import { MotionConfig } from "framer-motion";
import { SessionProvider } from "@/lib/session";
import { AbstractBackground } from "@/components/three/AbstractBackground";
import { PageTransition } from "@/components/PageTransition";
import { DemoBanner } from "@/components/demo/DemoBanner";
import { DEMO_MODE } from "@/lib/demo/mode";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = DEMO_MODE
  ? {
      title: "SBA Loan Underwriter — public demo (synthetic data)",
      description:
        "Public demo of AI-assisted SBA 7(a) credit-memo drafting with human review: synthetic data, mocked AI, nothing stored.",
      robots: { index: false, follow: false },
    }
  : {
      title: "SBA Loan Underwriter — draft review",
      description: "AI-assisted SBA 7(a) credit-memo drafting with human review (prototype; no automated credit decisions)",
    };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      {/* bg-slate-950 here is the fallback for the instant before
          AbstractBackground's own effects resolve (and for no-JS) -- the
          fixed, -z-10 canvas/gradient paints over it once ready. */}
      <body className="flex min-h-full flex-col bg-slate-950">
        <MotionConfig reducedMotion="user">
          <SessionProvider>
            <AbstractBackground />
            {DEMO_MODE && <DemoBanner />}
            <PageTransition>{children}</PageTransition>
          </SessionProvider>
        </MotionConfig>
      </body>
    </html>
  );
}
