import type { NextConfig } from "next";

// clocked. is a client-rendered app behind an auth gate: every page is a
// static shell and all data comes from Supabase in the browser. Cache
// Components / partial prefetching (which validate server-rendered segments)
// have nothing to act on here, so they stay off.
const nextConfig: NextConfig = {
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
        ],
      },
    ];
  },
};

export default nextConfig;
