import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  devIndicators: false,
  async headers() {
    if (process.env.NODE_ENV !== "production") return [];
    return [{
      source: "/:path*",
      headers: [
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Content-Security-Policy", value: [
          "script-src 'self' 'unsafe-inline'",
          "worker-src 'self' blob:",
          "connect-src 'self' data: blob: https://api.openai.com https://generativelanguage.googleapis.com https://openrouter.ai",
          "img-src 'self' data: blob:",
          "base-uri 'self'", "form-action 'self'", "object-src 'none'", "frame-ancestors 'none'",
        ].join("; ") },
      ],
    }];
  },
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
