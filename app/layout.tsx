import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Blackbox — the flight recorder for AI agents",
  description:
    "Paste an AI agent trace, replay it step by step, and find exactly where it looped, failed, or burned money. No SDK, no signup.",
  icons: [{ url: "/icon.svg", type: "image/svg+xml" }],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
