import { createServer } from 'vite'
import { getRequestListener } from '@hono/node-server'
import { makeApp } from '../server/http.js'
import { PORT, local } from './local.js'
import { people, seed, users } from './fixtures.js'
const port = Number(process.env.PORT || 5173)
const { db } = await local(PORT, true)
await db.tx(true, seed)
await db.tx(true, people)
const app = makeApp(db, `http://127.0.0.1:${port}`, users)
const listener = getRequestListener(app.fetch, { overrideGlobalObjects: false })
const server = await createServer({
  server: {
    host: '127.0.0.1',
    port,
    strictPort: true,
    fs: { deny: ['**/.env*', '**/.git/**', '**/.local/**', '**/*.pem', '**/*.key'] },
    watch: { ignored: ['**/.local/**'] },
  },
  plugins: [
    {
      name: 'local-api',
      configureServer(v) {
        v.middlewares.use((req, res, next) => {
          // Vercel does this with a rewrite.
          if (/^\/next(?=$|[?#])/.test(req.url || '')) req.url = req.url!.replace('/next', '/next/')
          if (/^\/(api\/|join(\.zh)?\.txt|openapi\.json)/.test(req.url || '')) void listener(req, res)
          else next()
        })
      },
    },
  ],
})
await server.listen()
server.printUrls()
