import { defineConfig } from 'vite'
import { review } from './scripts/review.js'

export default defineConfig({
  plugins: [review()],
  // Two sites: the one at / and the trial of the new one at /next.
  build: { rollupOptions: { input: { index: 'index.html', next: 'next/index.html' } } },
})
