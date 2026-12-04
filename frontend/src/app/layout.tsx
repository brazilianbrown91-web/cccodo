import type { Metadata } from "next";
import "./globals.css";
import { AppProvider } from "@/lib/store";
import { Toaster } from "@/components/Toaster";

export const metadata: Metadata = {
  title: "NetPulse — مراقبة الشبكات والتحكم بالأجهزة",
  description: "منصة سحابية لمراقبة أجهزة الشبكة والتحكم بها عن بُعد للشركات",
};

const themeInit = `try{var t=localStorage.getItem('netpulse-theme');if(t!=='light')document.documentElement.classList.add('dark')}catch(e){document.documentElement.classList.add('dark')}`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="ar" dir="rtl" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInit }} />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link
          rel="stylesheet"
          href="https://fonts.googleapis.com/css2?family=Cairo:wght@400;500;600;700;800&family=IBM+Plex+Mono:wght@400;500&display=swap"
        />
      </head>
      <body>
        <AppProvider>
          {children}
          <Toaster />
        </AppProvider>
      </body>
    </html>
  );
}
