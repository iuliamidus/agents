import type { NextConfig } from "next";

// The agent server runs as its own process (long-lived, holds SSE connections
// open, which is why it is not a Next route handler). Proxying /api through the
// dev server keeps the browser on one origin, so no CORS config and no
// hardcoded localhost:3001 in client code.
const SERVER_ORIGIN = process.env.OPENHOUSE_SERVER_ORIGIN ?? "http://localhost:3001";

const nextConfig: NextConfig = {
  // @openhouse/schema is consumed as TypeScript source rather than a built
  // artifact, so both renderers always see the schema as committed with no
  // build step to forget. Next has to compile it like first-party code.
  transpilePackages: ["@openhouse/schema"],
  // Its badge sits on top of the house's caption. Errors still show without it.
  devIndicators: false,
  async rewrites() {
    return [{ source: "/api/:path*", destination: `${SERVER_ORIGIN}/:path*` }];
  },
};

export default nextConfig;
