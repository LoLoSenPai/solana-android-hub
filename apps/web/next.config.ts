import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  images: {
    remotePatterns: ["/a/*", "/i/*", "/*", "/_uploads/*/*"].map(pathname => ({
      protocol: "https" as const, hostname: "solanaappstore.com", port: "", pathname, search: ""
    })),
    maximumRedirects: 0,
    maximumResponseBody: 5 * 1024 * 1024
  },
  transpilePackages: ["@hub/api-client", "@hub/config", "@hub/database", "@hub/domain", "@hub/solana", "@hub/validation"]
};

export default nextConfig;
