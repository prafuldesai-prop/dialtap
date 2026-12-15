import type { Metadata } from "next";
import { GeistSans } from "geist/font/sans";
import { GeistMono } from "geist/font/mono";
import { Theme } from "@radix-ui/themes";
import "@radix-ui/themes/styles.css";
import "./globals.css";

// Vercel sets VERCEL_PROJECT_PRODUCTION_URL; it makes link-preview images absolute.
const site = process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : "http://localhost:3100";

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: "DialTap", template: "%s · DialTap" },
  description: "Sales calling workspace with Vani, the live call assistant.",
};

// Follow the operating system's light/dark setting before first paint.
const themeScript = `(function(){var m=window.matchMedia('(prefers-color-scheme: dark)');function a(){document.documentElement.classList.toggle('dark',m.matches);document.documentElement.classList.toggle('light',!m.matches);}a();m.addEventListener('change',a);})();`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={`${GeistSans.variable} ${GeistMono.variable}`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body>
        <Theme accentColor="jade" grayColor="sage" radius="medium" scaling="100%" appearance="inherit">
          {children}
        </Theme>
      </body>
    </html>
  );
}
