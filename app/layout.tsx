import type { Metadata } from "next";
import { JetBrains_Mono, Sora } from "next/font/google";
import { UiLanguageProvider } from "@/src/i18n/ui-language";
import "./globals.css";

const sora = Sora({
  subsets: ["latin"],
  variable: "--font-body",
  weight: ["400", "500", "600", "700"],
});

const jetBrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  variable: "--font-mono",
  weight: ["400", "600"],
});

export const metadata: Metadata = {
  title: "Adaptive Gym Planner",
  description: "AI-assisted structured workout planning platform.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className={`${sora.variable} ${jetBrainsMono.variable}`}>
        <UiLanguageProvider>{children}</UiLanguageProvider>
      </body>
    </html>
  );
}
