import type { MetadataRoute } from "next";

/** Makes the web app installable on phones ("Add to Home screen") for parents and teachers. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "ScholaOS — School ERP",
    short_name: "ScholaOS",
    description: "Attendance, homework, fees, results and notices for your school.",
    start_url: "/login",
    scope: "/",
    display: "standalone",
    orientation: "portrait",
    background_color: "#f8fafc",
    theme_color: "#2563eb",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
