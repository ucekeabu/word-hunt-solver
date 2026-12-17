import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  // GitHub Pages serves the app under /word-hunt-solver/; the deploy workflow
  // sets BASE_PATH. Local dev and other hosts use the root.
  base: process.env.BASE_PATH || '/',
  plugins: [react()],
})
