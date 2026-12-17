import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  reactStrictMode: true,
  // The shared package ships TypeScript-built CommonJS; Next must compile it.
  transpilePackages: ['@dapurjaga/shared'],
  poweredByHeader: false,
};

export default nextConfig;
