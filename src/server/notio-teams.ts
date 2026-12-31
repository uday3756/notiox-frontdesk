/**
 * Thin client for the Notio Teams storefront host. Front Desk never renders the
 * public page itself — it writes `SiteConfig` drafts and asks Notio Teams to
 * snapshot them.
 */

import { env } from '~/lib/env'
import type { SiteConfig, ThemeSummary } from '~/lib/site-config'

const TIMEOUT_MS = 15_000

export type NotioTeamsResult<T> =
  | { ok: true; data: T }
  | { ok: false; status: number; error: string; detail?: unknown }

interface PublishedSnapshot {
  ownerSlug: string
  publishedAt: string
  publishedBy?: string
  config?: unknown
}

export interface PublishResult {
  ok: true
  ownerSlug: string
  publishedAt: string
  publicPath: string
}

function baseUrl() {
  return env.notioTeamsUrl().replace(/\/+$/, '')
}

/** Notio Teams origin, for resolving renderer-relative media paths. */
export function notioTeamsBaseUrl() {
  return baseUrl()
}

export function sandboxUrl(ownerSlug: string, pageSlug?: string) {
  const base = `${baseUrl()}/sandbox/${encodeURIComponent(ownerSlug)}`
  return pageSlug ? `${base}/${encodeURIComponent(pageSlug)}` : base
}

export function publicUrl(ownerSlug: string, pageSlug?: string) {
  const base = `${baseUrl()}/s/${encodeURIComponent(ownerSlug)}`
  return pageSlug ? `${base}/${encodeURIComponent(pageSlug)}` : base
}

/** Why the host would not take a save, for whoever looks after the keys. */
const LOCKED: Record<string, string> = {
  none: 'Front Desk has no key for it',
  wrong: 'the two keys are not the same',
  'not-set': 'it has no key of its own yet',
}

function lockedMessage(reason: string | undefined) {
  const why = LOCKED[reason ?? ''] ?? 'it asked for a key'
  console.error(`[notio-teams] refused to save: ${why}. Check NOTIO_TEAMS_KEY in both Vercel projects.`)
  return `The website service did not accept Front Desk, so your website was not changed. Please tell the NotioX team: ${why}.`
}

async function request<T>(
  path: string,
  init?: { method: 'PUT' | 'POST'; body: unknown },
): Promise<NotioTeamsResult<T>> {
  const key = env.notioTeamsKey()
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS)
  try {
    const res = await fetch(`${baseUrl()}${path}`, {
      method: init?.method || 'GET',
      headers: {
        Accept: 'application/json',
        ...(init ? { 'Content-Type': 'application/json' } : {}),
        // Only for changes. Reading needs no key, so it is not sent around for that.
        ...(init && key ? { Authorization: `Bearer ${key}` } : {}),
      },
      body: init ? JSON.stringify(init.body) : undefined,
      signal: controller.signal,
      cache: 'no-store',
    })
    const raw = await res.text()
    let parsed: unknown = null
    try {
      parsed = raw ? JSON.parse(raw) : null
    } catch {
      parsed = null
    }
    if (!res.ok) {
      const body = (parsed || {}) as { error?: string; detail?: unknown; code?: string; reason?: string }
      if (body.code === 'locked') return { ok: false, status: res.status, error: lockedMessage(body.reason) }
      return {
        ok: false,
        status: res.status,
        error: body.error || `Notio Teams returned ${res.status}`,
        detail: body.detail,
      }
    }
    return { ok: true, data: parsed as T }
  } catch (e) {
    const message =
      e instanceof Error && e.name === 'AbortError'
        ? `Notio Teams did not respond within ${TIMEOUT_MS / 1000}s`
        : e instanceof Error
          ? e.message
          : 'Notio Teams request failed'
    return { ok: false, status: 0, error: message }
  } finally {
    clearTimeout(timer)
  }
}

export async function getRemoteDraft(ownerSlug: string): Promise<SiteConfig | null> {
  const res = await request<SiteConfig>(`/api/sites/${encodeURIComponent(ownerSlug)}/draft`)
  if (res.ok) return res.data
  if (res.status === 404) return null
  throw new Error(res.error)
}

export async function getRemotePublished(ownerSlug: string): Promise<PublishedSnapshot | null> {
  const res = await request<PublishedSnapshot>(
    `/api/sites/${encodeURIComponent(ownerSlug)}/published`,
  )
  if (res.ok) return res.data
  if (res.status === 404) return null
  // Published snapshots are informational — never block the editor on them.
  return null
}

export async function putRemoteDraft(
  ownerSlug: string,
  site: SiteConfig,
): Promise<NotioTeamsResult<{ ok: true; savedAt?: string }>> {
  return request<{ ok: true; savedAt?: string }>(
    `/api/sites/${encodeURIComponent(ownerSlug)}/draft`,
    { method: 'PUT', body: site },
  )
}

export async function publishRemoteDraft(
  ownerSlug: string,
  publishedBy: string,
): Promise<NotioTeamsResult<PublishResult>> {
  return request<PublishResult>(`/api/sites/${encodeURIComponent(ownerSlug)}/publish`, {
    method: 'POST',
    body: { publishedBy },
  })
}

export async function listRemoteSites(): Promise<
  { ownerSlug: string; businessName: string; hasPublished: boolean; publishedAt: string | null }[]
> {
  const res = await request<{
    sites: {
      ownerSlug: string
      businessName: string
      hasPublished: boolean
      publishedAt: string | null
    }[]
  }>('/api/sites')
  if (!res.ok) return []
  return res.data.sites || []
}

export async function listRemoteThemes(): Promise<ThemeSummary[]> {
  const res = await request<{ themes: ThemeSummary[] }>('/api/themes')
  if (!res.ok) return []
  return res.data.themes || []
}

/** Human-readable error for the UI, including zod issue lists from a 400. */
export function describeFailure(
  res: { error: string; detail?: unknown },
): string {
  const detail = res.detail
  if (Array.isArray(detail) && detail.length) {
    const first = detail[0] as { path?: unknown; message?: unknown }
    const path = Array.isArray(first.path) ? first.path.join('.') : ''
    const message = typeof first.message === 'string' ? first.message : 'invalid value'
    return `${res.error}${path ? ` — ${path}: ${message}` : ` — ${message}`}`
  }
  return res.error
}
