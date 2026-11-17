import type { NextConfig } from 'next'

// SERVER_URL pode vir sem o esquema (ex.: "operacao-server:4120" da rede privada do Render)
const RAW_SERVER = process.env.SERVER_URL ?? `http://127.0.0.1:${process.env.SERVER_PORT ?? 4120}`
const SERVER = /^https?:\/\//.test(RAW_SERVER) ? RAW_SERVER : `http://${RAW_SERVER}`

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
