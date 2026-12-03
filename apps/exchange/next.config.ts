import type { NextConfig } from 'next'

// Served at nxgp.io/exchange through a rewrite on the marketing site, so every
// route and asset lives under /exchange.
const nextConfig: NextConfig = {
  basePath: '/exchange',
}

export default nextConfig
