import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";

export const metadata: Metadata = {
  title: "ScholaOS — Next-Generation School ERP",
  description:
    "School enterprise platform for academics, student & staff attendance, examinations, analytics, and finance.",
  applicationName: "ScholaOS",
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
  appleWebApp: { capable: true, title: "ScholaOS", statusBarStyle: "default" },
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
    <html lang="en">
      <head>
        <script dangerouslySetInnerHTML={{ __html: LIGHT_ONLY_CLEANUP_SCRIPT }} />
      </head>
      <body className="min-h-screen bg-slate-50 font-sans text-slate-900 antialiased">
        <AuthProvider>{children}</AuthProvider>
      </body>
    </html>
  );
}
