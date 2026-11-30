import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  experimental: {
    agentFeedback: true,
    // Reuse client-side router cache for dynamic segments for 30s — revisits
    // within the window skip the server roundtrip entirely. Default is 0.
    staleTimes: { dynamic: 30 },
  },
  cacheComponents: true,
  cacheLife: {
    // Dashboard list/stats freshness. Stale while revalidating, hard expire
    // after 5 minutes.
    dashboard: { stale: 30, revalidate: 30, expire: 300 },
  },
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
