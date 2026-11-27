/** @type {import('next').NextConfig} */
const nextConfig = {
  distDir: process.env.CANVAS_BUILD_DIR || ".next",
};

export default nextConfig;
