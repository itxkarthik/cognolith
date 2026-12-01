import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Cognolith",
    short_name: "Cognolith",
    description: "Organize your notes, documents, and AI conversations in one place.",
    start_url: "/dashboard",
    scope: "/",
    display: "standalone",
    background_color: "#F9F3E8",
    theme_color: "#F9F3E8",
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
