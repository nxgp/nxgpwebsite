import type { NextConfig } from 'next'

// Served at nxgp.io/exchange through a rewrite on the marketing site, so every
// route and asset lives under /exchange.
const nextConfig: NextConfig = {
  basePath: '/exchange',
  // @nxgp/ui ships TypeScript source.
  transpilePackages: ['@nxgp/ui'],
  async headers() {
    return [
      {
        // Not launched: no Exchange response is indexable, including the 404
        // served while the `exchange` flag is off.
        source: '/:path*',
        headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
      },
    ]
  },
}

export default nextConfig
