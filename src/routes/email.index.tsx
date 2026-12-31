import { Link, createFileRoute } from '@tanstack/react-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useOwnerQuery } from '~/components/useOwnerQuery'
import { describeCounts, showTimes } from '~/lib/campaign-progress'
import { EMAIL_DRAFT_EVENT, EMAIL_TEMPLATE_STORAGE_KEY, fillName, wrapCampaignHtml } from '~/lib/email-html'
import { productUpdate } from '~/lib/email-starters'
import { isShared } from '~/lib/offering-format'
import { getAccessToken } from '~/lib/session'
import { listOfferings } from '~/server/catalog'
import { getBootstrap, listClients } from '~/server/data'
import { listCampaigns, sendCampaignBatch, startCampaign, testSendCampaign } from '~/server/email'
import { generateEmailTemplate } from '~/server/email-ai'

export const Route = createFileRoute('/email/')({
  component: EmailPage,
})

function parseExtraEmails(raw: string): string[] {
  return raw
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter((e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e))
}

const FIRST_SUBJECT = 'Weekly check-in from your coach'
const FIRST_BODY =
  '<h2>Hi {{name}},</h2><p>Quick check-in from your Front Desk. How did this week go?</p>'

type Campaign = Awaited<ReturnType<typeof listCampaigns>>['campaigns'][number]

function EmailPage() {
  const fetchPage = useCallback(async (accessToken: string | undefined) => {
    const [clients, boot, offerings] = await Promise.all([
      listClients({ data: { accessToken } }),
      getBootstrap({ data: { accessToken } }),
      listOfferings({ data: { accessToken } }),
    ])
    return { ...clients, boot, offerings }
  }, [])
  const [campaigns, setCampaigns] = useState<Campaign[]>([])
  const state = useOwnerQuery(fetchPage, { requireAuth: true })

  const [prompt, setPrompt] = useState(
    'Write a weekly check-in for clients. Encourage one small win and invite them to reply.',
  )
  const [tone, setTone] = useState<'warm' | 'professional' | 'brief' | 'celebratory'>('warm')
  const [subject, setSubject] = useState(FIRST_SUBJECT)
  const [bodyHtml, setBodyHtml] = useState(FIRST_BODY)
  const [extraContent, setExtraContent] = useState('')
  const [imageUrl, setImageUrl] = useState('')
  const [videoUrl, setVideoUrl] = useState('')
  const [linkUrl, setLinkUrl] = useState('')
  const [linkLabel, setLinkLabel] = useState('Open link')
  const [recipientMode, setRecipientMode] = useState<'all' | 'selected'>('selected')
  const [selected, setSelected] = useState<string[]>([])
  const [extraEmails, setExtraEmails] = useState('')
  const [testTo, setTestTo] = useState('')
  const [previewWidth, setPreviewWidth] = useState<'desktop' | 'mobile'>('desktop')
  const [campaignId, setCampaignId] = useState<string | undefined>()
  /** The exact text that was tested. Who gets it is chosen after the test, so that is not part of it. */
  const [testedText, setTestedText] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [log, setLog] = useState<string | null>(null)

  const refreshCampaigns = useCallback(async () => {
    const accessToken = await getAccessToken()
    if (accessToken) setCampaigns((await listCampaigns({ data: { accessToken } })).campaigns)
  }, [])

  useEffect(() => {
    // The list is extra: the page still works when it cannot load.
    void refreshCampaigns().catch(() => undefined)
  }, [refreshCampaigns])

  const clients = state.status === 'ready' ? state.data.clients : []
  const ownerEmail = state.status === 'ready' ? state.data.boot.owner.email : ''
  const brand =
    state.status === 'ready' ? state.data.boot.owner.brand_name || 'NotioX Front Desk' : 'NotioX Front Desk'

  useEffect(() => {
    if (ownerEmail && !testTo) setTestTo(ownerEmail)
  }, [ownerEmail, testTo])

  const unsaved = useRef(false)
  unsaved.current = subject !== FIRST_SUBJECT || bodyHtml !== FIRST_BODY

  // A template left by the assistant: on opening this page, or while it is already open.
  useEffect(() => {
    const pickUp = () => {
      try {
        const raw = sessionStorage.getItem(EMAIL_TEMPLATE_STORAGE_KEY)
        if (!raw) return
        sessionStorage.removeItem(EMAIL_TEMPLATE_STORAGE_KEY)
        if (unsaved.current && !confirm('Replace the email you are writing with the assistant’s draft?')) return
        const parsed = JSON.parse(raw) as {
          subject?: string
          bodyHtml?: string
          extraContent?: string
          imageUrl?: string
          videoUrl?: string
          linkUrl?: string
          linkLabel?: string
          recipientMode?: 'all' | 'selected'
          clientIds?: string[]
        }
        if (parsed.subject) setSubject(parsed.subject)
        if (parsed.bodyHtml) setBodyHtml(parsed.bodyHtml)
        if (parsed.extraContent) setExtraContent(parsed.extraContent)
        if (parsed.imageUrl) setImageUrl(parsed.imageUrl)
        if (parsed.videoUrl) setVideoUrl(parsed.videoUrl)
        if (parsed.linkUrl) setLinkUrl(parsed.linkUrl)
        if (parsed.linkLabel) setLinkLabel(parsed.linkLabel)
        if (parsed.recipientMode) {
          setRecipientMode(parsed.recipientMode)
          setSelected(parsed.clientIds || [])
        }
      } catch {
        /* ignore */
      }
    }
    pickUp()
    window.addEventListener(EMAIL_DRAFT_EVENT, pickUp)
    return () => window.removeEventListener(EMAIL_DRAFT_EVENT, pickUp)
  }, [])

  // The preview shows what the first client would get.
  const sampleName = clients[0]?.full_name
  const media = useMemo(
    () => ({
      imageUrl: imageUrl || undefined,
      videoUrl: videoUrl || undefined,
      linkUrl: linkUrl || undefined,
      linkLabel: linkLabel || undefined,
    }),
    [imageUrl, videoUrl, linkUrl, linkLabel],
  )

  const previewHtml = useMemo(() => {
    const filled = fillName(bodyHtml, sampleName, 'html')
    return wrapCampaignHtml({
      brand,
      bodyHtml: filled || '<p style="color:#64748b">Generate a template or write the HTML to preview it here.</p>',
      extraContent: fillName(extraContent, sampleName, 'html'),
      media,
      stopUrl: '#',
    })
  }, [bodyHtml, brand, extraContent, media, sampleName])

  const textNow = JSON.stringify([subject, bodyHtml, extraContent, media])
  const tested = testedText === textNow

  function toggle(id: string) {
    setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]))
  }

  function attachLink(val: string) {
    if (!val || state.status !== 'ready') return
    const [kind, id] = val.split(':', 2)
    const pack = state.data.offerings
    if (kind === 'offering') {
      const link = pack.links.find((l) => l.offeringId === id)
      const off = pack.offerings.find((o) => o.id === id)
      if (link) {
        setLinkUrl(link.url)
        setLinkLabel(off ? `Open ${off.title}` : 'Open offering')
      }
    }
    if (kind === 'session') {
      const sess = pack.sessions.find((s) => s.id === id)
      const off = sess ? pack.offerings.find((o) => o.id === sess.offering_id) : undefined
      const link = off ? pack.links.find((l) => l.offeringId === off.id) : undefined
      if (link && sess) {
        setLinkUrl(`${link.url}#session-${sess.id}`)
        setLinkLabel(sess.title)
      }
    }
  }

  async function onGenerate() {
    setBusy(true)
    setLog(null)
    try {
      const accessToken = await getAccessToken()
      if (!accessToken) throw new Error('Sign in required')
      const result = await generateEmailTemplate({
        data: {
          accessToken,
          prompt,
          tone,
          imageUrl: imageUrl || undefined,
          videoUrl: videoUrl || undefined,
          linkUrl: linkUrl || undefined,
          linkLabel: linkLabel || undefined,
          brand,
        },
      })
      if (!result.ok) throw new Error('Generate failed')
      setSubject(result.subject)
      setBodyHtml(result.html)
      setLog(
        result.source === 'llm'
          ? 'AI wrote this HTML. Send a test, then mail selected clients or extra emails.'
          : result.warning
            ? `Starter template (${result.warning}). You can still edit, test, and send.`
            : 'Starter template ready. Edit it, send a test, then mail clients.',
      )
    } catch (err) {
      setLog(err instanceof Error ? err.message : 'Generate failed')
    } finally {
      setBusy(false)
    }
  }

  function onProductUpdate() {
    const starter = productUpdate(brand)
    setSubject(starter.subject)
    setBodyHtml(starter.bodyHtml)
    setLog('Product update ready. Edit it, send a test, then mail clients.')
  }

  /** Sends a few people at a time until everybody is done or the server says stop. */
  async function carryOn(id: string) {
    setBusy(true)
    let waits = 0
    try {
      for (;;) {
        const accessToken = await getAccessToken()
        if (!accessToken) throw new Error('Sign in required')
        const result = await sendCampaignBatch({ data: { accessToken, campaignId: id } })
        const progress = describeCounts(result.counts)
        if (result.state === 'done') {
          setLog(`Finished: ${progress}.`)
          return
        }
        if (result.state === 'paused') {
          setLog(`Stopped: ${progress}. ${showTimes(result.reason || '')}`)
          return
        }
        if (result.state === 'busy') {
          waits += 1
          if (waits > 5) {
            setLog(`${progress}. Another window is still sending. Check again in 5 minutes.`)
            return
          }
          await new Promise((done) => setTimeout(done, 3000))
        }
        setLog(`Sending: ${progress}. Keep this page open.`)
      }
    } catch (err) {
      setLog(
        `${err instanceof Error ? err.message : 'Sending stopped'}. Press Carry on to continue: nobody gets it twice.`,
      )
    } finally {
      setBusy(false)
      void refreshCampaigns().catch(() => undefined)
    }
  }

  async function onTest() {
    setBusy(true)
    setLog(null)
    try {
      const accessToken = await getAccessToken()
      if (!accessToken) throw new Error('Sign in required')
      if (!subject || !bodyHtml) throw new Error('Generate or write a template first')
      const result = await testSendCampaign({
        data: {
          accessToken,
          campaignId,
          subject,
          bodyHtml,
          extraContent: extraContent || undefined,
          testToEmail: testTo || undefined,
          media,
        },
      })
      if (result.campaignId) setCampaignId(result.campaignId)
      setTestedText(result.ok ? textNow : undefined)
      setLog(
        result.ok
          ? `Test sent to ${result.testedTo}. Now choose who gets it, then press Send to clients.`
          : showTimes(result.error || 'Test send failed'),
      )
    } catch (err) {
      setLog(err instanceof Error ? err.message : 'Test failed')
    } finally {
      setBusy(false)
    }
  }

  async function onSend() {
    if (!tested || !campaignId) {
      setLog('Send a test to a known address first.')
      return
    }
    setBusy(true)
    setLog(null)
    try {
      const accessToken = await getAccessToken()
      if (!accessToken) throw new Error('Sign in required')
      const extras = parseExtraEmails(extraEmails)
      if (recipientMode === 'selected' && selected.length === 0 && extras.length === 0) {
        throw new Error('Select clients and/or add extra emails')
      }
      await startCampaign({
        data: {
          accessToken,
          campaignId,
          recipientMode,
          recipientClientIds: selected,
          extraEmails: extras,
        },
      })
      // This campaign is under way. Another send needs its own test.
      setCampaignId(undefined)
      setTestedText(undefined)
      await carryOn(campaignId)
    } catch (err) {
      setLog(err instanceof Error ? err.message : 'Send failed')
    } finally {
      setBusy(false)
    }
  }

  if (state.status === 'loading') {
    return <p style={{ color: 'var(--nx-muted)' }}>Loading…</p>
  }
  if (state.status === 'error') {
    return <div className="nx-callout">{state.message}</div>
  }

  const readyToSend = Boolean(subject && bodyHtml)

  return (
    <div className="nx-split">
      <div className="nx-panel nx-form-grid nx-animate-in">
        <h2 className="nx-panel-title">Write</h2>
        <p className="nx-panel-muted" style={{ margin: 0 }}>
          Describe the email and generate it, or edit the HTML yourself. It is sent by <strong>NotioX</strong>,
          or from your own mailbox if you saved one in <Link to="/settings">Settings</Link>. Every email has a
          link to stop getting them.
        </p>
        <div>
          <label className="nx-label" htmlFor="prompt">
            What should this email say?
          </label>
          <textarea
            id="prompt"
            className="nx-textarea"
            style={{ minHeight: 96 }}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
        </div>
        <div>
          <label className="nx-label" htmlFor="tone">
            Tone
          </label>
          <select
            id="tone"
            className="nx-select"
            value={tone}
            onChange={(e) => setTone(e.target.value as typeof tone)}
          >
            <option value="warm">Warm</option>
            <option value="professional">Professional</option>
            <option value="brief">Brief</option>
            <option value="celebratory">Celebratory</option>
          </select>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem' }}>
          <button
            className="nx-btn nx-btn-primary"
            type="button"
            disabled={busy || prompt.trim().length < 8}
            onClick={onGenerate}
          >
            {busy ? 'Working…' : 'Generate with AI'}
          </button>
          <button className="nx-btn nx-btn-ghost" type="button" disabled={busy} onClick={onProductUpdate}>
            Product update template
          </button>
        </div>
        <div>
          <label className="nx-label" htmlFor="subject">
            Subject
          </label>
          <input
            id="subject"
            className="nx-input"
            value={subject}
            onChange={(e) => setSubject(e.target.value)}
            required
          />
        </div>
        <div>
          <label className="nx-label" htmlFor="body">
            Body (HTML · {'{{name}}'} becomes each person’s name)
          </label>
          <textarea
            id="body"
            className="nx-textarea"
            style={{ minHeight: 140, fontFamily: 'IBM Plex Mono, monospace', fontSize: '0.82rem' }}
            value={bodyHtml}
            onChange={(e) => setBodyHtml(e.target.value)}
          />
        </div>
        <div>
          <label className="nx-label" htmlFor="imageUrl">
            Image URL
          </label>
          <input
            id="imageUrl"
            className="nx-input"
            type="url"
            placeholder="https://…"
            value={imageUrl}
            onChange={(e) => setImageUrl(e.target.value)}
          />
        </div>
        <div>
          <label className="nx-label" htmlFor="videoUrl">
            Video URL (YouTube or file)
          </label>
          <input
            id="videoUrl"
            className="nx-input"
            type="url"
            placeholder="https://youtube.com/watch?v=…"
            value={videoUrl}
            onChange={(e) => setVideoUrl(e.target.value)}
          />
        </div>
        <div>
          <label className="nx-label" htmlFor="linkUrl">
            Hyperlink
          </label>
          <input
            id="linkUrl"
            className="nx-input"
            type="url"
            placeholder="https://www.notiolive.com"
            value={linkUrl}
            onChange={(e) => setLinkUrl(e.target.value)}
          />
          <input
            className="nx-input"
            style={{ marginTop: '0.4rem' }}
            placeholder="Button label"
            value={linkLabel}
            onChange={(e) => setLinkLabel(e.target.value)}
          />
          {state.data.offerings.offerings.some(isShared) && (
            <select
              className="nx-select"
              style={{ marginTop: '0.4rem' }}
              defaultValue=""
              onChange={(e) => attachLink(e.target.value)}
            >
              <option value="">Attach an offering or session…</option>
              {state.data.offerings.offerings.filter(isShared).map((o) => (
                <option key={o.id} value={`offering:${o.id}`}>
                  Offering · {o.title}
                </option>
              ))}
              {state.data.offerings.sessions.map((s) => {
                const off = state.data.offerings.offerings.find((o) => o.id === s.offering_id)
                if (off && !isShared(off)) return null
                return (
                  <option key={s.id} value={`session:${s.id}`}>
                    Session · {off?.title || 'Offering'} · {s.title}
                  </option>
                )
              })}
            </select>
          )}
        </div>
        <div>
          <label className="nx-label" htmlFor="extra">
            Extra content (optional)
          </label>
          <textarea
            id="extra"
            className="nx-textarea"
            style={{ minHeight: 64 }}
            value={extraContent}
            onChange={(e) => setExtraContent(e.target.value)}
          />
        </div>

        <h2 className="nx-panel-title" style={{ marginTop: '0.4rem' }}>
          Send
        </h2>
        <div>
          <label className="nx-label" htmlFor="testTo">
            1. Send a test to a known email first
          </label>
          <input
            id="testTo"
            className="nx-input"
            type="email"
            value={testTo}
            onChange={(e) => setTestTo(e.target.value)}
            placeholder="you@clinic.com"
          />
        </div>
        <div>
          <label className="nx-label" htmlFor="mode">
            2. Client recipients
          </label>
          <select
            id="mode"
            className="nx-select"
            value={recipientMode}
            onChange={(e) => setRecipientMode(e.target.value as 'all' | 'selected')}
          >
            <option value="selected">Selected clients</option>
            <option value="all">All active clients</option>
          </select>
        </div>
        {recipientMode === 'selected' && (
          <div style={{ display: 'grid', gap: '0.35rem' }}>
            {clients.length === 0 ? (
              <p className="nx-panel-muted" style={{ margin: 0 }}>
                No linked clients yet — use extra emails below.
              </p>
            ) : (
              clients.map((c) => (
                <label key={c.id} style={{ display: 'flex', gap: '0.5rem', alignItems: 'center' }}>
                  <input type="checkbox" checked={selected.includes(c.id)} onChange={() => toggle(c.id)} />
                  {c.full_name || c.email}{' '}
                  <span style={{ color: 'var(--nx-muted)', fontSize: '0.8rem' }}>{c.email}</span>
                </label>
              ))
            )}
          </div>
        )}
        <div>
          <label className="nx-label" htmlFor="extraEmails">
            Extra emails (optional, comma or line separated)
          </label>
          <textarea
            id="extraEmails"
            className="nx-textarea"
            style={{ minHeight: 64 }}
            placeholder="parent@school.edu, nurse@clinic.org"
            value={extraEmails}
            onChange={(e) => setExtraEmails(e.target.value)}
          />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.55rem' }}>
          <button
            className="nx-btn nx-btn-ghost"
            type="button"
            disabled={busy || !readyToSend || !testTo}
            onClick={onTest}
          >
            Send test
          </button>
          <button className="nx-btn nx-btn-primary" type="button" disabled={busy || !tested} onClick={onSend}>
            Send to clients
          </button>
        </div>
        {readyToSend && !tested && !busy && (
          <p className="nx-panel-muted" style={{ margin: 0 }}>
            {testedText ? 'The email changed after the test. ' : ''}Send a test to unlock Send to clients.
          </p>
        )}
        {log && (
          <p role="status" style={{ margin: 0, fontSize: '0.92rem' }}>
            {log}
          </p>
        )}

        {campaigns.length > 0 && (
          <>
            <h2 className="nx-panel-title" style={{ marginTop: '0.4rem' }}>
              Sent campaigns
            </h2>
            <ul style={{ display: 'grid', gap: '0.75rem', listStyle: 'none', margin: 0, padding: 0 }}>
              {campaigns.map((campaign) => (
                <li key={campaign.id} style={{ display: 'grid', gap: '0.25rem', justifyItems: 'start' }}>
                  <strong>{campaign.subject}</strong>
                  <span style={{ color: 'var(--nx-muted)', fontSize: '0.85rem' }}>
                    {new Date(campaign.startedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}:{' '}
                    {describeCounts(campaign.counts)}
                  </span>
                  {campaign.reason && (
                    <span style={{ fontSize: '0.85rem' }}>{showTimes(campaign.reason)}</span>
                  )}
                  {campaign.state !== 'done' && (
                    <button
                      className="nx-btn nx-btn-ghost"
                      type="button"
                      disabled={busy}
                      onClick={() => void carryOn(campaign.id)}
                    >
                      Carry on
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>

      <div className="nx-panel nx-animate-in-delay" style={{ display: 'grid', gap: '0.75rem', alignContent: 'start' }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '0.5rem' }}>
          <h2 className="nx-panel-title" style={{ marginBottom: 0 }}>
            Live preview
          </h2>
          <div style={{ display: 'flex', gap: '0.35rem' }}>
            <button
              type="button"
              className={previewWidth === 'desktop' ? 'nx-chip nx-chip-active' : 'nx-chip'}
              onClick={() => setPreviewWidth('desktop')}
            >
              Desktop
            </button>
            <button
              type="button"
              className={previewWidth === 'mobile' ? 'nx-chip nx-chip-active' : 'nx-chip'}
              onClick={() => setPreviewWidth('mobile')}
            >
              Mobile
            </button>
          </div>
        </div>
        <p style={{ margin: 0, fontSize: '0.92rem' }}>
          Subject: <strong>{fillName(subject, sampleName) || '(no subject)'}</strong>
        </p>
        <div
          style={{
            display: 'grid',
            placeItems: 'center',
            background: '#eef2f6',
            borderRadius: '0.5rem',
            padding: '0.75rem',
          }}
        >
          <iframe
            title="Email live preview"
            srcDoc={previewHtml}
            sandbox=""
            style={{
              width: previewWidth === 'mobile' ? '340px' : '100%',
              maxWidth: '100%',
              height: '520px',
              border: '1px solid var(--nx-line)',
              borderRadius: '0.5rem',
              background: '#fff',
            }}
          />
        </div>
      </div>
    </div>
  )
}
