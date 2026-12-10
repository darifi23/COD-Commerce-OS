import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Dev proxy: the API base (VITE_API_URL) is a full URL such as
// http://localhost:5000/api/v1. The proxy target is the server origin
// (the trailing /api/v1 is stripped); in production the built SPA is
// served separately and VITE_API_URL points at the deployed API.
const apiUrl = process.env.VITE_API_URL || ''
const proxyTarget = apiUrl.replace(/\/api\/v1\/?$/, '') || 'http://localhost:5000'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: proxyTarget,
        changeOrigin: true,
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 600,
    rollupOptions: {
      output: {
        manualChunks: {
          'vendor-react': ['react', 'react-dom', 'react-router-dom'],
          'vendor-query': ['@tanstack/react-query'],
          'vendor-forms': ['react-hook-form', '@hookform/resolvers', 'zod'],
          'vendor-ui': ['lucide-react', 'clsx', 'tailwind-merge'],
        },
      },
    },
  },
})
