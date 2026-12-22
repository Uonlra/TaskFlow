import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  allowedDevOrigins: ["127.0.0.1"],
  // Keep the idle indicator from covering app controls during browser tests.
  devIndicators: process.env.PLAYWRIGHT_TEST === "1" ? false : undefined,
  reactStrictMode: true,
  async headers() {
    return [
      {
        source: "/reset-password",
        headers: [{ key: "Referrer-Policy", value: "no-referrer" }],
      },
    ];
  },
};

export default nextConfig;
