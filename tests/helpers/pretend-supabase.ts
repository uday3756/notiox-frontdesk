import { createHmac, randomInt, randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { PGlite, type Transaction } from '@electric-sql/pglite'

/**
 * A small stand-in for Supabase on this computer: a real Postgres in memory with the real
 * migration applied, answering the same web addresses the Supabase library calls. It switches to
 * the caller's database role, so table rights and row rules are really checked.
 */
const SECRET = 'only-for-tests-on-this-computer'
const b64 = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url')

export function makeKey(claims: Record<string, unknown>) {
  const body = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ exp: Math.floor(Date.now() / 1000) + 36_000, ...claims })}`
  return `${body}.${createHmac('sha256', SECRET).update(body).digest('base64url')}`
}

function readKey(token: string | undefined): Record<string, unknown> | null {
  const [head, body, mac] = (token || '').split('.')
  if (!head || !body || mac !== createHmac('sha256', SECRET).update(`${head}.${body}`).digest('base64url')) return null
  return JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
}

const quote = (name: string) => `"${name.replace(/"/g, '""')}"`
const splitList = (value: string) =>
  [...value.matchAll(/"((?:[^"\\]|\\.)*)"|([^,]+)/g)].map((m) => m[1] ?? m[2]!)

class Refused extends Error {
  constructor(public status: number, public body: Record<string, unknown>) {
    super(String(body.message ?? body.msg ?? status))
  }
}

type User = {
  id: string
  email: string
  raw_app_meta_data: Record<string, unknown>
  raw_user_meta_data: Record<string, unknown>
  password: string | null
  recovery_code: string | null
  created_at: string
  last_sign_in_at: string | null
}

const publicUser = (user: User) => ({
  id: user.id,
  aud: 'authenticated',
  role: 'authenticated',
  email: user.email,
  app_metadata: user.raw_app_meta_data ?? {},
  user_metadata: user.raw_user_meta_data ?? {},
  created_at: user.created_at,
  last_sign_in_at: user.last_sign_in_at,
})

export async function startPretendSupabase(sqlFiles: string[], opts: { port?: number } = {}) {
  const db = await PGlite.create()
  for (const file of sqlFiles) await db.exec(readFileSync(file, 'utf8'))

  /** Open sessions and whose they are. */
  const sessions = new Map<string, string>()
  /** Every call that changed a login, so a test can prove none was made. */
  const authChanges: string[] = []

  function session(user: User) {
    const sid = randomUUID()
    sessions.set(sid, user.id)
    return {
      access_token: makeKey({ sub: user.id, role: 'authenticated', email: user.email, session_id: sid }),
      token_type: 'bearer',
      expires_in: 36_000,
      expires_at: Math.floor(Date.now() / 1000) + 36_000,
      refresh_token: randomUUID(),
      user: publicUser(user),
    }
  }
  const oneUser = async (where: string, value: string) =>
    (await db.query<User>(`select * from auth.users where ${where} = $1 and deleted_at is null`, [value])).rows[0]

  async function auth(path: string, method: string, query: URLSearchParams, body: any, bearer: string) {
    const claims = readKey(bearer)
    const isServer = claims?.role === 'service_role'
    if (path === '/token' && query.get('grant_type') === 'password') {
      const user = await oneUser('email', String(body.email).toLowerCase())
      if (!user || user.password !== body.password) {
        throw new Refused(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' })
      }
      return session(user)
    }
    if (path === '/verify' && method === 'POST') {
      const user = await oneUser('email', String(body.email).toLowerCase())
      if (!user || body.type !== 'recovery' || !user.recovery_code || user.recovery_code !== body.token) {
        throw new Refused(403, { code: 403, error_code: 'otp_expired', msg: 'Token has expired or is invalid' })
      }
      await db.query('update auth.users set recovery_code = null where id = $1', [user.id])
      return session(user)
    }
    if (path.startsWith('/admin/')) {
      if (!isServer) throw new Refused(403, { code: 403, msg: 'User not allowed' })
      if (path === '/admin/generate_link') {
        const user = await oneUser('email', String(body.email).toLowerCase())
        // Only "recovery" refuses an unknown address on the real service. Other kinds create a login.
        if (body.type !== 'recovery') throw new Refused(422, { code: 422, msg: `pretend server: ${body.type} not allowed` })
        if (!user) throw new Refused(404, { code: 404, error_code: 'user_not_found', msg: 'User with this email not found' })
        const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
        await db.query('update auth.users set recovery_code = $2 where id = $1', [user.id, code])
        authChanges.push(`code ${user.email}`)
        return { ...publicUser(user), action_link: '', email_otp: code, hashed_token: randomUUID(), verification_type: 'recovery', redirect_to: '' }
      }
      if (path === '/admin/users' && method === 'POST') {
        const email = String(body.email).toLowerCase()
        if (await oneUser('email', email)) {
          throw new Refused(422, { code: 422, error_code: 'email_exists', msg: 'A user with this email address has already been registered' })
        }
        await db.query('insert into auth.users (email, password, raw_app_meta_data, raw_user_meta_data) values ($1, $2, $3::jsonb, $4::jsonb)', [
          email, body.password ?? null, JSON.stringify(body.app_metadata ?? {}), JSON.stringify(body.user_metadata ?? {}),
        ])
        authChanges.push(`create ${email}`)
        return publicUser((await oneUser('email', email))!)
      }
      const id = path.match(/^\/admin\/users\/([0-9a-f-]+)$/)?.[1]
      const user = id ? await oneUser('id', id) : undefined
      if (!user) throw new Refused(404, { code: 404, error_code: 'user_not_found', msg: 'User not found' })
      if (method === 'PUT') {
        authChanges.push(`change ${user.email}: ${Object.keys(body).join(',')}`)
        await db.query(
          `update auth.users set password = coalesce($2, password),
             raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || $3::jsonb where id = $1`,
          [user.id, body.password ?? null, JSON.stringify(body.app_metadata ?? {})],
        )
        return publicUser((await oneUser('id', user.id))!)
      }
      return publicUser(user)
    }
    const sub = String(claims?.sub ?? '')
    const sid = String(claims?.session_id ?? '')
    const user = sub && sessions.get(sid) === sub ? await oneUser('id', sub) : undefined
    if (path === '/logout') {
      for (const [id, owner] of sessions) {
        if (id === sid || (owner === sub && query.get('scope') !== 'local')) sessions.delete(id)
      }
      return null
    }
    if (path === '/user' && user) return publicUser(user)
    throw new Refused(401, { code: 401, msg: 'invalid JWT' })
  }

  async function asCaller<T>(bearer: string, run: (tx: Transaction) => Promise<T>) {
    const claims = readKey(bearer)
    const role = claims?.role === 'service_role' ? 'service_role' : claims?.role === 'authenticated' ? 'authenticated' : 'anon'
    return db.transaction(async (tx) => {
      await tx.query(`select set_config('request.jwt.claims', $1, true)`, [JSON.stringify(claims ?? {})])
      await tx.exec(`set local role ${role}`)
      return run(tx)
    })
  }

  async function callFunction(tx: Transaction, name: string, args: Record<string, unknown>) {
    const { rows } = await tx.query<{ names: string[] | null; types: string[]; many: boolean; row: boolean }>(
      `select p.proargnames as names, array(select format_type(t, null) from unnest(p.proargtypes) t) as types,
              p.proretset as many, p.proretset and p.prorettype = 'record'::regtype as row
       from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname = $1`, [name])
    const fn = rows[0]
    if (!fn) throw new Refused(404, { code: 'PGRST202', message: `Could not find the function public.${name} in the schema cache` })
    const given = Object.keys(args)
    const cols = given.map((arg) => `${quote(arg)} ${fn.types[fn.names!.indexOf(arg)] ?? 'text'}`)
    const call = `public.${quote(name)}(${given.map((arg) => `${quote(arg)} => a.${quote(arg)}`).join(', ')})`
    const from = given.length ? `from jsonb_to_record($1::jsonb) as a(${cols.join(', ')})` : ''
    const params = given.length ? [JSON.stringify(args)] : []
    if (fn.many) return (await tx.query(`select f.* ${from}${from ? ',' : ' from'} ${call} f`, params)).rows
    return ((await tx.query<{ v: unknown }>(`select ${call} as v ${from}`, params)).rows[0]?.v ?? null) as unknown
  }

  function where(query: URLSearchParams) {
    const parts: string[] = []
    const values: unknown[] = []
    for (const [name, raw] of query) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict', 'columns'].includes(name)) continue
      const [, not, op, value] = raw.match(/^(not\.)?([a-z]+)\.([\s\S]*)$/) ?? []
      const col = `${quote(name)}`
      let sql: string
      if (op === 'eq' || op === 'neq') sql = `${col}::text ${op === 'eq' ? '=' : '<>'} $${values.push(value)}`
      else if (op === 'in') sql = `${col}::text = any($${values.push(splitList(value!.slice(1, -1)))}::text[])`
      else if (op === 'like' || op === 'ilike') sql = `${col}::text ${op} $${values.push(value!.replaceAll('*', '%'))}`
      else if (op === 'is') sql = `${col} is ${value === 'null' ? 'null' : value === 'true' ? 'true' : 'false'}`
      else if (op && ['gt', 'gte', 'lt', 'lte'].includes(op)) {
        sql = `${col} ${{ gt: '>', gte: '>=', lt: '<', lte: '<=' }[op]} $${values.push(value)}::text::timestamptz`
      } else throw new Refused(400, { code: 'PGRST100', message: `pretend server: filter not supported: ${name}=${raw}` })
      parts.push(not ? `not (${sql})` : sql)
    }
    return { sql: parts.length ? ` where ${parts.join(' and ')}` : '', values }
  }

  async function table(tx: Transaction, name: string, method: string, query: URLSearchParams, body: any, prefer: string) {
    const exists = await tx.query(`select 1 from pg_tables where schemaname = 'public' and tablename = $1`, [name])
    if (!exists.rows.length) {
      throw new Refused(404, { code: 'PGRST205', message: `Could not find the table 'public.${name}' in the schema cache` })
    }
    const target = `public.${quote(name)}`
    const wanted = query.get('select')
    const cols = !wanted || wanted === '*' ? '*' : wanted.split(',').map((c) => quote(c.trim())).join(', ')
    const { sql, values } = where(query)
    const back = prefer.includes('return=representation') ? ` returning ${cols}` : ''
    if (method === 'GET' || method === 'HEAD') {
      const order = query.get('order')?.split(',').map((o) => {
        const [col, dir] = o.split('.')
        return `${quote(col!)} ${dir === 'desc' ? 'desc' : 'asc'}`
      })
      const limit = query.get('limit') ? ` limit ${Number(query.get('limit'))}` : ''
      return (await tx.query(`select ${cols} from ${target}${sql}${order ? ` order by ${order.join(', ')}` : ''}${limit}`, values)).rows
    }
    if (method === 'DELETE') return (await tx.query(`delete from ${target}${sql}${back}`, values)).rows
    if (method === 'PATCH') {
      const keys = Object.keys(body)
      const set = keys.map((k) => `${quote(k)} = (select ${quote(k)} from jsonb_populate_record(null::${target}, $${values.length + 1}::jsonb))`)
      return (await tx.query(`update ${target} set ${set.join(', ')}${sql}${back}`, [...values, JSON.stringify(body)])).rows
    }
    const rows = Array.isArray(body) ? body : [body]
    const keys = [...new Set(rows.flatMap((row) => Object.keys(row)))].map(quote).join(', ')
    const conflict = prefer.includes('resolution=ignore-duplicates')
      ? ` on conflict${query.get('on_conflict') ? ` (${query.get('on_conflict')})` : ''} do nothing`
      : ''
    if (prefer.includes('resolution=merge-duplicates')) throw new Refused(400, { message: 'pretend server: merge not supported' })
    return (await tx.query(
      `insert into ${target} (${keys}) select ${keys} from jsonb_populate_recordset(null::${target}, $1::jsonb)${conflict}${back}`,
      [JSON.stringify(rows)],
    )).rows
  }

  const storage = { asked: [] as string[], bucket: null as Record<string, unknown> | null }

  const server = http.createServer(async (req, res) => {
    const reply = (status: number, body: unknown) => {
      res.writeHead(status, {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
        'access-control-allow-headers': '*, authorization, apikey, content-type, x-client-info, prefer, accept-profile, content-profile, x-supabase-api-version',
        'access-control-allow-methods': '*',
      })
      res.end(status === 204 || body === undefined ? undefined : JSON.stringify(body))
    }
    if (req.method === 'OPTIONS') return reply(200, null)
    try {
      const url = new URL(req.url!, 'http://localhost')
      let text = ''
      for await (const chunk of req) text += chunk
      const body = text ? JSON.parse(text) : {}
      const bearer = String(req.headers.authorization ?? req.headers.apikey ?? '').replace(/^Bearer /, '')
      if (url.pathname.startsWith('/auth/v1')) {
        const answer = await auth(url.pathname.slice(8), req.method!, url.searchParams, body, bearer)
        return reply(answer === null ? 204 : 200, answer)
      }
      if (url.pathname.startsWith('/storage/v1/')) {
        const path = url.pathname.slice(12)
        storage.asked.push(`${req.method} ${path}`)
        if (path === 'bucket' && req.method === 'GET') return reply(200, storage.bucket ? [storage.bucket] : [])
        if (path.startsWith('bucket')) {
          storage.bucket = { ...storage.bucket, name: 'storefront-media', ...(body as object) }
          return reply(200, { name: 'storefront-media' })
        }
        if (path.startsWith('object/upload/sign/')) return reply(200, { url: `/${path}?token=t` })
        return reply(200, [])
      }
      const [, fn] = url.pathname.match(/^\/rest\/v1\/rpc\/(\w+)$/) ?? []
      if (fn) return reply(200, await asCaller(bearer, (tx) => callFunction(tx, fn, body)))
      const [, name] = url.pathname.match(/^\/rest\/v1\/(\w+)$/) ?? []
      if (!name) return reply(404, { message: `pretend server: no such address ${url.pathname}` })
      const prefer = String(req.headers.prefer ?? '')
      const rows = await asCaller(bearer, (tx) => table(tx, name, req.method!, url.searchParams, body, prefer))
      if (String(req.headers.accept).includes('vnd.pgrst.object')) {
        if (rows.length !== 1) {
          return reply(406, { code: 'PGRST116', message: 'Cannot coerce the result to a single JSON object', details: `The result contains ${rows.length} rows` })
        }
        return reply(200, rows[0])
      }
      if (req.method !== 'GET' && !prefer.includes('return=representation')) return reply(204, undefined)
      return reply(200, rows)
    } catch (e) {
      if (e instanceof Refused) return reply(e.status, e.body)
      const err = e as Error & { code?: string }
      return reply(err.code === '42501' ? 403 : err.code === '23505' ? 409 : 400, { code: err.code ?? 'XX000', message: err.message })
    }
  })
  await new Promise<void>((done) => server.listen(opts.port ?? 0, '127.0.0.1', done))

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    anonKey: makeKey({ role: 'anon' }),
    serviceKey: makeKey({ role: 'service_role' }),
    db,
    authChanges,
    storage,
    addUser: async (user: { email: string; password?: string; app?: Record<string, unknown> }) =>
      (await db.query<{ id: string }>(
        'insert into auth.users (email, password, raw_app_meta_data) values ($1, $2, $3::jsonb) returning id',
        [user.email, user.password ?? null, JSON.stringify(user.app ?? {})],
      )).rows[0]!.id,
    tokenFor: async (id: string) => session((await oneUser('id', id))!).access_token,
    stop: async () => {
      server.closeAllConnections()
      await new Promise<void>((done) => server.close(() => done()))
      await db.close()
    },
  }
}
