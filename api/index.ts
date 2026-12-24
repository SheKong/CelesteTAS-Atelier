// The site is closed while it moves to another database: every address answers the same, and nothing is read.
// Pages lead to public/moving.html (see vercel.json). What stood here is in server/production.ts, and goes
// back with a revert of this commit.
const say = '网站在搬家，换新版，弄好就回来，数据都在。'

export default {
  fetch: () =>
    Response.json(
      { error: { code: 'MOVING', message: 'The site is moving and will be back soon.', details: { say } } },
      { status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': '3600' } },
    ),
}
