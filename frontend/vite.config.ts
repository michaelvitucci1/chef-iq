import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The app calls the API on its own origin (/api, /ws). In production nginx
// forwards those to the backend; here the Vite dev/preview servers do the same.
const BACKEND = process.env.BACKEND_URL ?? 'http://localhost:8000'

const proxy = {
  '/api': { target: BACKEND, changeOrigin: true },
  '/ws': { target: BACKEND.replace(/^http/, 'ws'), ws: true, changeOrigin: true },
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: { proxy },
  preview: { proxy },
})
