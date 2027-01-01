import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.dirname(fileURLToPath(import.meta.url))

/** @type {import('next').NextConfig} */

// `NEXT_OUTPUT=export` builds a fully static site into ./out (a static export for any static host). Without it, a normal Next.js build.
const isExport = process.env.NEXT_OUTPUT === 'export'
const isDev = process.env.NODE_ENV !== 'production'

const nextConfig = {
  reactStrictMode: true,
  // Next 16 appends its own agent notes to AGENTS.md on every start; this project keeps that file by hand.
  agentRules: false,
  experimental: { agentUpgrade: false },
  output: isExport ? 'export' : undefined,
  images: { unoptimized: true },
  // The Arc Studio preview loads the dev server from a *.preview.studio.arc.io page, which Next treats as another origin.
  allowedDevOrigins: ['*.preview.studio.arc.io', 'studio.arc.io', '*.e2b.app', '*.e2b.dev'],
  // Dev/preview only: the Predict.live server (bun run predict:server) is on this machine, so /api/predict is proxied to it.
  // Production builds talk to NEXT_PUBLIC_PREDICT_API_URL instead (a rewrite to localhost would not exist on a host).
  async rewrites() {
    if (isExport || !isDev) return []
    const target = process.env.PREDICT_PROXY_TARGET || 'http://127.0.0.1:3001'
    const launchpad = process.env.LAUNCHPAD_PROXY_TARGET || 'http://127.0.0.1:3002'
    return [
      { source: '/api/predict/:path*', destination: `${target}/api/predict/:path*` },
      { source: '/api/launchpad/:path*', destination: `${launchpad}/api/launchpad/:path*` },
    ]
  },
  // Silences the multiple-lockfile warning: this folder is the project root.
  outputFileTracingRoot: root,
  webpack: (config) => {
    config.resolve.alias = {
      ...config.resolve.alias,
      '@': path.join(root, 'src'),
      // Optional, uninstalled x402 payment plug-ins that Coinbase's wallet SDK (a ConnectKit dependency) only loads if used.
      '@x402/evm': false,
      '@x402/svm': false,
      '@x402/core': false,
      // React Native storage that MetaMask's SDK only uses inside a React Native app.
      '@react-native-async-storage/async-storage': false,
    }
    // Optional wallet-SDK dependencies that are not needed in the browser.
    config.resolve.fallback = { ...config.resolve.fallback, fs: false, net: false, tls: false }
    config.externals.push('pino-pretty', 'lokijs', 'encoding')
    return config
  },
}

export default nextConfig
