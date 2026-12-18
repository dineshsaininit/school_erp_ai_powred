import type { Metadata, Viewport } from "next";
import { Providers } from "./providers";
import "./globals.css";


export const metadata: Metadata = {
  title: { default: "Aasiom · School OS", template: "%s · Aasiom" },
  description: "School management portal of Aasiom School OS — a general-purpose school ERP.",
  icons: { icon: "/favicon.svg" },
};
export const viewport: Viewport = {
  themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f4f6fb" }, { media: "(prefers-color-scheme: dark)", color: "#090c16" }],
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="font-sans">
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
