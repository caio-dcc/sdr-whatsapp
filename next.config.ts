import type { NextConfig } from 'next'

const SERVER = process.env.SERVER_URL ?? `http://127.0.0.1:${process.env.SERVER_PORT ?? 4120}`

const config: NextConfig = {
  reactStrictMode: true,
  // a interface fala com o servidor Node (Baileys/LangChain) pelo mesmo endereço: sem CORS e com cookie de sessão
  async rewrites() {
    return [
      { source: '/api/:path*', destination: `${SERVER}/api/:path*` },
      { source: '/webhook/:path*', destination: `${SERVER}/webhook/:path*` },
    ]
  },
  experimental: { optimizePackageImports: ['@mantine/core', '@mantine/hooks', '@tabler/icons-react', '@mantine/dates', '@mantine/charts'] },
}

export default config
