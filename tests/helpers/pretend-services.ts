import http from 'node:http'
import type { AddressInfo } from 'node:net'

/** Stand-ins for the AI and the website host, on this computer only. */
export async function startPretendServices() {
  const state = {
    /** What the AI says next. A plain object becomes its JSON answer. */
    answer: {} as unknown,
    asked: [] as { role: string; content: string }[][],
    drafts: {} as Record<string, any>,
    draftWrites: 0,
    websiteDown: false,
    /** The key the website host asks for before it saves or publishes. Null: it asks for none. */
    websiteKey: null as string | null,
    /** What was sent with each call to the website host. */
    websiteCalls: [] as { method: string; path: string; authorization?: string }[],
    published: {} as Record<string, any>,
    /** What voice hears, or an HTTP status when it fails. */
    heard: { text: '' } as unknown,
  }
  const server = http.createServer((req, res) => {
    let body = ''
    req.on('data', (part) => (body += part))
    req.on('end', () => {
      const send = (status: number, value: unknown) => {
        res.writeHead(status, { 'content-type': 'application/json' })
        res.end(JSON.stringify(value))
      }
      if (req.url === '/ai/chat/completions') {
        state.asked.push(JSON.parse(body).messages)
        const content = typeof state.answer === 'string' ? state.answer : JSON.stringify(state.answer)
        return send(200, { choices: [{ message: { content } }] })
      }
      if (req.url === '/ai/audio/transcriptions') {
        return typeof state.heard === 'number' ? send(state.heard, { error: 'no' }) : send(200, state.heard)
      }
      const slug = req.url?.match(/^\/api\/sites\/([^/]+)\/draft$/)?.[1]
      if (state.websiteDown) return send(500, { error: 'down' })
      state.websiteCalls.push({ method: req.method!, path: req.url!, authorization: req.headers.authorization })
      if (state.websiteKey !== null && req.method !== 'GET') {
        const sent = req.headers.authorization
        if (sent !== `Bearer ${state.websiteKey}`) return send(401, { error: 'no', code: 'locked', reason: sent ? 'wrong' : 'none' })
      }
      const publishing = req.method === 'POST' && req.url?.match(/^\/api\/sites\/([^/]+)\/publish$/)?.[1]
      if (publishing && state.drafts[publishing]) {
        const publishedAt = new Date().toISOString()
        state.published[publishing] = { publishedAt, config: state.drafts[publishing] }
        return send(200, { ok: true, ownerSlug: publishing, publishedAt, publicPath: `/s/${publishing}` })
      }
      if (slug && req.method === 'PUT') {
        state.draftWrites += 1
        state.drafts[slug] = JSON.parse(body)
        return send(200, { ok: true })
      }
      if (slug && state.drafts[slug]) return send(200, state.drafts[slug])
      if (req.url === '/api/sites') return send(200, [])
      send(404, { error: 'none' })
    })
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  return { state, url, stop: () => new Promise((done) => server.close(done)) }
}
