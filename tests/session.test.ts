import { AuthApiError, AuthRetryableFetchError } from '@supabase/supabase-js'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const getSession = vi.fn()
const browser = vi.hoisted(() => ({ client: null as unknown }))
vi.mock('~/lib/supabase.browser', () => ({ configureSupabaseBrowser: vi.fn(), getSupabaseBrowser: () => browser.client }))
const config = vi.hoisted(() => ({ get: vi.fn() }))
vi.mock('~/server/public-config', () => ({ getPublicConfig: config.get }))
const { readSession } = await import('~/lib/session')

beforeEach(() => {
  browser.client = { auth: { getSession } }
  config.get.mockResolvedValue({})
})

describe('who is signed in', () => {
  it('is somebody with a session', async () => {
    getSession.mockResolvedValue({ data: { session: { access_token: 'abc' } }, error: null })
    expect(await readSession()).toEqual({ token: 'abc', signedOut: false })
  })

  it('is nobody without one, or when it was taken away', async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null })
    expect(await readSession()).toEqual({ token: null, signedOut: true })
    getSession.mockResolvedValue({ data: { session: null }, error: new AuthApiError('Refresh Token Not Found', 400, 'refresh_token_not_found') })
    expect(await readSession()).toEqual({ token: null, signedOut: true })
  })

  it('is not known when the connection fails', async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: new AuthRetryableFetchError('Failed to fetch', 0) })
    expect(await readSession()).toEqual({ token: null, signedOut: false })
    browser.client = null
    config.get.mockRejectedValue(new Error('Failed to fetch'))
    await expect(readSession()).rejects.toThrow('Failed to fetch')
  })
})
