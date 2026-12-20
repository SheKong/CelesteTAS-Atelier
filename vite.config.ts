import { defineConfig } from 'vite'
import { review } from './scripts/review.js'

export default defineConfig({ plugins: [review()] })
