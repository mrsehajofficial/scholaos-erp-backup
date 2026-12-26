import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";

const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "School OS — Next-Generation School ERP",
  description:
    "School enterprise platform for academics, student & staff attendance, examinations, analytics, and finance.",
  applicationName: "School OS",
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "School OS", statusBarStyle: "default" },
};

export const viewport: Viewport = {
  themeColor: "#2563eb",
  width: "device-width",
  initialScale: 1,
};

const LIGHT_ONLY_CLEANUP_SCRIPT = `
(function() {
  try {
    document.documentElement.classList.remove("dark");
    localStorage.removeItem("scholaos.theme");
  } catch (e) {}
})();
`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={inter.variable}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: LIGHT_ONLY_CLEANUP_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-[#f3f6fa] font-sans text-slate-900 antialiased">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
