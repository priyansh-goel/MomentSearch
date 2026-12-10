import type { NextConfig } from "next";

// The console is a client app over the local API, so cache components and partial
// prefetching stay off (they fight live timers and localStorage).
const nextConfig: NextConfig = {
  devIndicators: false,
  // Let the dev server hydrate at 127.0.0.1 and on the Tailscale link (scripts/tailscale_up.sh).
  allowedDevOrigins: ["127.0.0.1", "**.ts.net"],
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
