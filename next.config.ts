import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // Separate development artifacts from production builds and other dev ports.
  distDir: process.env.NODE_ENV === 'development'
    ? `.next-dev/port-${Number(process.env.PORT) || 3000}`
    : '.next',
  experimental: { serverActions: { bodySizeLimit: '52mb' } },
  reactStrictMode: true,
  outputFileTracingRoot: path.resolve(__dirname),
};

export default nextConfig;
