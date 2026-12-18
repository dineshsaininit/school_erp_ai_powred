/** @type {import('next').NextConfig} */
const API_PROXY_TARGET = (process.env.API_PROXY_TARGET || "").replace(/\/$/, "");

// This folder is the whole web app. Without this, a stray package-lock.json higher up (for example in the user's home folder)
// makes Next.js treat that folder as the project and watch everything in it.
const root = import.meta.dirname;

const nextConfig = {
  turbopack: { root },
  outputFileTracingRoot: root,
  reactStrictMode: true,
  // Render's free API sleeps when idle and needs ~30-60 s to wake; don't cut proxied requests off at the 30 s default.
  experimental: { proxyTimeout: 120_000 },
  // In hosted setups (e.g. Render) the browser calls /api/v1 on the web app's own domain and Next.js
  // forwards it to the API. This keeps the SameSite=Strict session cookie first-party.
  async rewrites() {
    return API_PROXY_TARGET ? [{ source: "/api/v1/:path*", destination: `${API_PROXY_TARGET}/api/v1/:path*` }] : [];
  },
};
export default nextConfig;
