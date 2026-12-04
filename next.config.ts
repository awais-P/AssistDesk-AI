import type { NextConfig } from "next";

const isProduction = process.env.NODE_ENV === "production";

/** Sent with every response (SEC-14). */
const commonHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  ...(isProduction ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }] : []),
];

const scriptSrc =
  process.env.NODE_ENV === "production"
    ? "script-src 'self' 'unsafe-inline'"
    : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";

/**
 * Every page except the chat widget: no other site may put it in a frame (clickjacking),
 * and forms, plugins, scripts and <base> stay on this origin.
 */
const appHeaders = [
  { key: "X-Frame-Options", value: "DENY" },
  {
    key: "Content-Security-Policy",
    value: `frame-ancestors 'none'; ${scriptSrc}; base-uri 'self'; form-action 'self'; object-src 'none'`,
  },
  { key: "Permissions-Policy", value: "camera=(), geolocation=(), microphone=(self), payment=()" },
];

/**
 * The widget is meant to be framed by customers' websites. Which sites may show it is
 * checked by the widget itself against the chatbot's Allowed Domains (fail-closed).
 */
const widgetHeaders = [
  {
    key: "Content-Security-Policy",
    value: `${scriptSrc}; base-uri 'self'; form-action 'self'; object-src 'none'`,
  },
];

const nextConfig: NextConfig = {
  // A second dev server (e.g. the one the UI tests use) can set NEXT_DIST_DIR to build into its
  // own folder. Two `next dev` servers sharing .next overwrite each other's files and break pages.
  distDir: process.env.NEXT_DIST_DIR || ".next",
  devIndicators: false,
  // The app lives inside a bigger folder that has its own package-lock.json (testenv, report
  // tooling). Without this, Turbopack takes that folder as the project root and watches all of it.
  turbopack: { root: process.cwd() },
  // Server-only libraries are loaded from node_modules at runtime instead of being compiled
  // into every route that uses them: much less to compile in development and a smaller build.
  serverExternalPackages: [
    "unpdf",
    "mammoth",
    "word-extractor",
    "@langchain/core",
    "@langchain/langgraph",
    "@langchain/openai",
    "@pinecone-database/pinecone",
    "stripe",
    "imapflow",
    "mailparser",
    "nodemailer",
    "pg",
    "@prisma/adapter-pg",
    "bcryptjs",
    "undici",
  ],
  async headers() {
    return [
      { source: "/:path*", headers: commonHeaders },
      { source: "/:path((?!widget(?:/|$)).*)", headers: appHeaders },
      { source: "/widget/:path*", headers: widgetHeaders },
    ];
  },
};

export default nextConfig;
