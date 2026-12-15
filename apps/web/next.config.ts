import path from 'node:path';
import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
    output: process.env.MFR_DESKTOP_BUILD === '1' ? 'standalone' : undefined,
    outputFileTracingRoot: path.resolve(__dirname, '../..'),
    async redirects() {
        // Old bookmarks and links still point at the retired upload route name.
        return [{ source: '/fileupload', destination: '/add', permanent: false }];
    },
    experimental: {
        agentUpgrade: 'security' as any,
    },
};

export default nextConfig;
