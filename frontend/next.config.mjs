/** @type {import('next').NextConfig} */
// GITHUB_PAGES=true builds a static export for GitHub Pages (see .github/workflows/pages.yml).
const pages = process.env.GITHUB_PAGES === "true";

const nextConfig = {
  reactStrictMode: true,
  output: pages ? "export" : "standalone",
  basePath: process.env.NEXT_BASE_PATH || "",
  trailingSlash: pages,
  images: { unoptimized: true },
};
export default nextConfig;
