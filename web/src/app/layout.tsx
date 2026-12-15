import type { Metadata } from "next";
import "./globals.css";
import { AuthProvider } from "@/lib/auth-context";

export const metadata: Metadata = {
  title: "ScholaOS — Next-Generation School ERP",
  description:
    "School enterprise platform for academics, student & staff attendance, examinations, analytics, and finance.",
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
