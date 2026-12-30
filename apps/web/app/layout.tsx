import type { Metadata } from "next";
import { Albert_Sans, Geist, Geist_Mono, Gloock } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// The dollhouse: one face for signs and titles, one for everything you read.
const display = Gloock({ variable: "--font-display", weight: "400", subsets: ["latin"] });
const body = Albert_Sans({ variable: "--font-body", subsets: ["latin"] });

export const metadata: Metadata = {
  title: "Open House",
  description: "AI agents shop and pay through a policy and audit gateway. Watch them work.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="en"
      className={`${geistSans.variable} ${geistMono.variable} ${display.variable} ${body.variable} h-full antialiased`}
    >
      <body className="min-h-full flex flex-col">{children}</body>
    </html>
  );
}
