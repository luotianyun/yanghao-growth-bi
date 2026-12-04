import type { Metadata } from "next";
import { IBM_Plex_Mono, IBM_Plex_Sans } from "next/font/google";

import "./globals.css";

const plexSans = IBM_Plex_Sans({
  variable: "--font-plex-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
});

const plexMono = IBM_Plex_Mono({
  variable: "--font-plex-mono",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "养号增长 BI",
  description: "独立部署的养号 BI 看板，支持管理总览、团队执行和账号维护。",
  openGraph: {
    title: "养号增长 BI",
    description: "独立部署的养号 BI 看板，支持管理总览、团队执行和账号维护。",
  },
  twitter: {
    card: "summary",
    title: "养号增长 BI",
    description: "独立部署的养号 BI 看板，支持管理总览、团队执行和账号维护。",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-CN">
      <body className={`${plexSans.variable} ${plexMono.variable}`}>{children}</body>
    </html>
  );
}
