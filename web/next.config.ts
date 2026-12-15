import type { NextConfig } from "next";

const internalApiBase =
  process.env.INTERNAL_API_BASE_URL ?? "http://127.0.0.1:8000/api/v1";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  experimental: {
    proxyTimeout: 120_000,
  },
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${internalApiBase}/:path*`,
      },
    ];
  },
};

export default nextConfig;
