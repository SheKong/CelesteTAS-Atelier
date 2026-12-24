import { defineConfig } from 'vite'
import { review } from './scripts/review.js'

export default defineConfig({
  plugins: [review()],
  // Two sites: the one at / and the trial of the new one at /next.
  build: {
    rollupOptions: { input: { index: 'index.html', next: 'next/index.html' } },
    // The content policy in vercel.json only lets files through. A picture written into the styles is blocked.
    assetsInlineLimit: (file) => (/[\\/]next[\\/]art[\\/]/.test(file) ? false : undefined),
  },
})
