import type { Metadata } from "next";
import "./globals.css";

const title = "Blackbox — the flight recorder for AI agents";
const description =
  "Paste an AI agent trace, replay it step by step, and find exactly where it looped, failed, or burned money. Fork the run, fix it, and export a regression test. No SDK, no signup.";

export const metadata: Metadata = {
  metadataBase: new URL("https://agent-flight-recorder.amplify.app"),
  title,
  description,
  keywords: [
    "AI agent debugging",
    "agent trace",
    "flight recorder",
    "LangSmith",
    "Langfuse",
    "OpenTelemetry GenAI",
    "Amazon Bedrock",
    "AWS Amplify",
  ],
  icons: [
    { url: "/icon.svg", type: "image/svg+xml" },
    { url: "/icon-512.png", type: "image/png", sizes: "512x512" },
  ],
  openGraph: {
    title,
    description,
    url: "https://agent-flight-recorder.amplify.app",
    siteName: "Blackbox",
    type: "website",
    images: [{ url: "/og.png", width: 1200, height: 630, alt: "Blackbox — the flight recorder for AI agents" }],
  },
  twitter: {
    card: "summary_large_image",
    title,
    description,
    images: ["/og.png"],
  },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
