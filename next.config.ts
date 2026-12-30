import type { NextConfig } from "next";

const APP_BUILD_ID =
  process.env.VERCEL_GIT_COMMIT_SHA?.slice(0, 7) ||
  `b-${Math.floor(Date.now() / 1000).toString(36)}`;

const nextConfig: NextConfig = {
  reactStrictMode: true,
  serverExternalPackages: ["pg", "msedge-tts", "ws"],
  images: {
    unoptimized: true,
  },
  experimental: {
    webpackMemoryOptimizations: true,
    optimizePackageImports: ["lucide-react"],
  },
  env: {
    NEXT_PUBLIC_APP_BUILD: APP_BUILD_ID,
  },
  async headers() {
    return [
      {
        source: "/",
        headers: [
          {
            key: "Cache-Control",
            value: "no-store, no-cache, must-revalidate, max-age=0",
          },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          {
            key: "Cache-Control",
            value: "no-store, no-cache, must-revalidate, max-age=0",
          },
        ],
      },
      {
        source: "/manifest.webmanifest",
        headers: [
          {
            key: "Cache-Control",
            value: "no-store, no-cache, must-revalidate, max-age=0",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
