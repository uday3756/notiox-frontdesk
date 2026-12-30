import net from 'node:net'
import type { AddressInfo } from 'node:net'

export type CaughtMail = { from: string; to: string[]; raw: string; signedInAs: string }

/** Where the server is in taking one email. `end` is after the whole message arrived. */
export type Stage = 'auth' | 'from' | 'to' | 'data' | 'end'

/** Return a reply line to refuse, 'drop' to cut the line, or nothing to accept. */
export type Answer = (stage: Stage, value: string) => string | undefined

/** A tiny mail server on this computer. Nothing it receives is delivered. */
export async function startPretendMailServer(accept: { user: string; pass: string }) {
  const caught: CaughtMail[] = []
  const state = { connections: 0, answer: (() => undefined) as Answer }

  const server = net.createServer((socket) => {
    state.connections += 1
    let buffer = ''
    let inData = false
    let user = ''
    let mail = { from: '', to: [] as string[] }
    const say = (line: string) => socket.write(`${line}\r\n`)
    /** True when the test told the server to refuse or cut the line here. */
    const refused = (stage: Stage, value: string) => {
      const reply = state.answer(stage, value)
      if (reply === 'drop') socket.destroy()
      else if (reply) say(reply)
      return Boolean(reply)
    }
    say('220 pretend mail server')
    socket.on('error', () => undefined)
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      for (;;) {
        if (inData) {
          const end = buffer.indexOf('\r\n.\r\n')
          if (end < 0) return
          const message = { ...mail, raw: buffer.slice(0, end), signedInAs: user }
          buffer = buffer.slice(end + 5)
          inData = false
          mail = { from: '', to: [] }
          const reply = state.answer('end', message.to[0] ?? '')
          // A line cut after the message arrived: the server has the email, the sender can't know.
          if (!reply || reply === 'drop') caught.push(message)
          if (reply === 'drop') socket.destroy()
          else say(reply ?? '250 kept')
          continue
        }
        const eol = buffer.indexOf('\r\n')
        if (eol < 0) return
        const line = buffer.slice(0, eol)
        buffer = buffer.slice(eol + 2)
        const address = line.match(/<([^>]*)>/)?.[1] ?? ''
        if (/^EHLO/i.test(line)) say('250-pretend\r\n250 AUTH PLAIN')
        else if (/^AUTH PLAIN /i.test(line)) {
          const [, name, pass] = Buffer.from(line.slice(11), 'base64').toString('utf8').split('\0')
          if (refused('auth', name ?? '')) continue
          if (name === accept.user && pass === accept.pass) {
            user = name
            say('235 signed in')
          } else say('535 5.7.8 Error: authentication failed')
        } else if (/^MAIL FROM:/i.test(line)) {
          if (refused('from', address)) continue
          mail = { from: address, to: [] }
          say('250 ok')
        } else if (/^RCPT TO:/i.test(line)) {
          if (refused('to', address)) continue
          mail.to.push(address)
          say('250 ok')
        } else if (/^DATA/i.test(line)) {
          if (refused('data', mail.to[0] ?? '')) continue
          inData = true
          say('354 go on')
        } else if (/^QUIT/i.test(line)) {
          say('221 bye')
          socket.end()
        } else say('250 ok')
      }
    })
  })

  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  return {
    port: (server.address() as AddressInfo).port,
    caught,
    connections: () => state.connections,
    /** Decide how the server answers from now on. */
    answer: (next: Answer) => {
      state.answer = next
    },
    stop: () => new Promise<void>((done) => server.close(() => done())),
  }
}

/** Undo quoted-printable and base64 so a test can read the message as a person would. */
export function readable(raw: string): string {
  const parts = raw.split(/\r\n--[^\r\n]+\r\n/)
  return parts
    .map((part) => {
      const [head = '', ...rest] = part.split('\r\n\r\n')
      const body = rest.join('\r\n\r\n')
      if (/transfer-encoding: base64/i.test(head)) {
        return `${head}\n${Buffer.from(body.replace(/\s/g, ''), 'base64').toString('utf8')}`
      }
      if (/transfer-encoding: quoted-printable/i.test(head)) {
        const bytes = body
          .replace(/=\r\n/g, '')
          .replace(/=([0-9A-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
        return `${head}\n${Buffer.from(bytes, 'latin1').toString('utf8')}`
      }
      return part
    })
    .join('\n')
}

/** One header of a raw message, with folded lines joined and encoded words made readable. */
export function header(raw: string, name: string): string {
  const head = raw.split('\r\n\r\n')[0]!.replace(/\r\n[ \t]+/g, ' ')
  const value = head.match(new RegExp(`^${name}: (.*)$`, 'im'))?.[1] ?? ''
  return value
    .replace(/(=\?[^?]+\?[QB]\?[^?]*\?=)\s+(?==\?)/gi, '$1')
    .replace(/=\?[^?]+\?([QB])\?([^?]*)\?=/gi, (_, kind: string, text: string) =>
      kind.toUpperCase() === 'B'
        ? Buffer.from(text, 'base64').toString('utf8')
        : Buffer.from(
            text
              .replace(/_/g, ' ')
              .replace(/=([0-9A-F]{2})/gi, (_all, hex: string) => String.fromCharCode(parseInt(hex, 16))),
            'latin1',
          ).toString('utf8'),
    )
}
