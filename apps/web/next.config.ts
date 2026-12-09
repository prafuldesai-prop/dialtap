import type { NextConfig } from "next";

// The dashboard is opened from other PCs on the office LAN (http://<server-ip>:3000).
// `next dev` blocks dev assets for hostnames other than localhost unless they are listed here
// (only the hostname is matched; `*` = one label). `next start` is not affected.
// Add the server's hostname via DEV_ORIGINS="dialtip-pc,192.168.1.20" if it is not a private IPv4.
const lanOrigins = [
  "192.168.*.*",
  "10.*.*.*",
  ...Array.from({ length: 16 }, (_, i) => `172.${16 + i}.*.*`),
  "*.local",
  ...(process.env.DEV_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  allowedDevOrigins: lanOrigins,
};

export default nextConfig;
