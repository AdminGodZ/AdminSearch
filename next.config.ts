import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin();

const isDevelopment = process.env.NODE_ENV !== "production";

const cspDirectives = [
  ["default-src", "'self'"],
  ["base-uri", "'self'"],
  ["object-src", "'none'"],
  ["frame-ancestors", "'self'"],
  ["form-action", "'self'"],
  [
    "script-src",
    "'self'",
    "'unsafe-inline'",
    ...(isDevelopment ? ["'unsafe-eval'"] : []),
  ],
  ["style-src", "'self'", "'unsafe-inline'"],
  ["img-src", "'self'", "data:", "http:", "https:"],
  ["font-src", "'self'", "data:"],
  [
    "connect-src",
    "'self'",
    ...(isDevelopment
      ? ["http://localhost:*", "http://127.0.0.1:*", "ws:", "wss:"]
      : []),
  ],
  ["frame-src", "'none'"],
];

const contentSecurityPolicy = cspDirectives
  .map((directive) => directive.join(" "))
  .join("; ");

const nextConfig: NextConfig = {
  output: "standalone",
  devIndicators: false,
  serverExternalPackages: ["ioredis", "impit", "undici"],
  experimental: {
    // Pages that were loaded ahead stay good for a day, not for 5 minutes: a
    // host such as Railway puts the server to sleep, and a click in a tab
    // left open would wait for it to wake up. Nothing on them gets old, the
    // settings themselves come from the browser. Results are never kept.
    staleTimes: { static: 24 * 60 * 60 },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          {
            key: "Content-Security-Policy",
            value: contentSecurityPolicy,
          },
          {
            key: "Referrer-Policy",
            value: "strict-origin-when-cross-origin",
          },
          {
            key: "Permissions-Policy",
            value:
              "camera=(), microphone=(self), geolocation=(), payment=(), usb=(), serial=(), bluetooth=(), browsing-topics=()",
          },
          {
            key: "X-Content-Type-Options",
            value: "nosniff",
          },
          {
            key: "X-Frame-Options",
            value: "SAMEORIGIN",
          },
        ],
      },
    ];
  },
};

export default withNextIntl(nextConfig);
