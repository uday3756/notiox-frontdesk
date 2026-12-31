import { MAX_GALLERY } from '~/lib/offering-format'
import type { SupabaseClient } from '@supabase/supabase-js'
import type {
  AssignmentStatus,
  GoogleCalendarConnection,
  OwnerAppConnection,
  OwnerAudience,
  OwnerOffering,
  OwnerOfferingPlanLink,
  OwnerOfferingSection,
  OwnerOfferingSession,
  OwnerPlan,
  OwnerSmtpConfig,
  OwnerStorefrontLink,
  OwnerTask,
  OwnerTaskAssignment,
  OwnerTopic,
  WorkSignal,
} from '~/lib/types'
import { normalizeAudience } from '~/lib/audience'
import type { BinEntry } from '~/lib/bin'
import type { Booking, DeskSettings, DeskStaff } from '~/lib/desk'
import type { ClientHomeLink, IntakeForm, PracticeSettings, SessionNote } from '~/lib/practice'
import type { SetAsideOffering } from '~/lib/site-config'
import type { TodayQuiet } from '~/lib/today'
import { getSupabaseAdmin } from '~/lib/supabase.server'

const MARKER = '__nxfd__'

export type WorkspaceBlob = {
  topics: OwnerTopic[]
  tasks: OwnerTask[]
  assignments: OwnerTaskAssignment[]
  app?: OwnerAppConnection | null
  smtp?: OwnerSmtpConfig | null
  audience?: OwnerAudience | null
  offerings?: OwnerOffering[]
  offeringSections?: OwnerOfferingSection[]
  offeringSessions?: OwnerOfferingSession[]
  plans?: OwnerPlan[]
  /** Many-to-many: a plan can be attached to many offerings and vice versa. */
  offeringPlanLinks?: OwnerOfferingPlanLink[]
  /** Topic id → offering id. Lives here because fd_topics has no offering column. */
  topicOfferings?: Record<string, string>
  googleCalendar?: GoogleCalendarConnection | null
  /** Notio Teams site binding: which ownerSlug this doctor publishes to. */
  storefront?: OwnerStorefrontLink | null
  staff?: DeskStaff[]
  desk?: DeskSettings
  bookings?: Booking[]
  sessionNotes?: SessionNote[]
  intakeForms?: IntakeForm[]
  clientHomes?: ClientHomeLink[]
  practice?: PracticeSettings | null
  /** Deleted things that can still be brought back, newest first. */
  bin?: BinEntry[]
  /** Website settings of offerings that are not on the website now, for when they return. */
  siteOfferings?: SetAsideOffering[]
  /** What stays off the Today board for a while, because it was just done or put off. */
  todayQuiet?: TodayQuiet
  /** Changes on every write; `mutateWorkspace` compares it to detect races. */
  fdRev?: string
  bio?: string
}

type Blob = WorkspaceBlob

function emptyBlob(): Blob {
  return {
    topics: [],
    tasks: [],
    assignments: [],
    app: null,
    smtp: null,
    audience: null,
    offerings: [],
    offeringSections: [],
    offeringSessions: [],
    plans: [],
    offeringPlanLinks: [],
    topicOfferings: {},
    googleCalendar: null,
    storefront: null,
    staff: [],
    desk: {},
    bookings: [],
    sessionNotes: [],
    intakeForms: [],
    clientHomes: [],
    practice: null,
    bin: [],
    siteOfferings: [],
    todayQuiet: {},
    bio: '',
  }
}

function str(value: unknown): string | null {
  return typeof value === 'string' && value.trim() ? value : null
}

/** Fills fields added after an offering was saved, so older blobs keep loading. */
export function normalizeOffering(raw: OwnerOffering): OwnerOffering {
  const r = raw as Partial<OwnerOffering>
  return {
    ...raw,
    image_url: str(r.image_url),
    gallery_urls: Array.isArray(r.gallery_urls)
      ? r.gallery_urls.filter((u): u is string => typeof u === 'string' && /^https?:\/\//.test(u)).slice(0, MAX_GALLERY)
      : [],
    is_one_to_one: r.is_one_to_one === true,
    mode: r.mode === 'online' ? 'online' : 'onsite',
    place: str(r.place),
    online_url: str(r.online_url),
    offering_code: str(r.offering_code),
    starts_on: isoDate(r.starts_on),
    ends_on: isoDate(r.ends_on),
    term: r.term === 'monthly' || r.term === 'fixed' ? r.term : null,
    visibility: r.visibility === 'draft' || r.visibility === 'private' ? r.visibility : 'public',
  }
}

function isoDate(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null
}

function normalizePlan(raw: unknown): OwnerPlan | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Partial<OwnerPlan>
  const amount = Number(r.price?.amount)
  const currency = str(r.price?.currency)
  if (!str(r.id) || !str(r.name) || !Number.isFinite(amount) || amount < 0 || !currency) return null
  return { ...(r as OwnerPlan), price: { amount, currency: currency.toUpperCase() } }
}

function normalizeWorkspaceCatalog(blob: Blob): Blob {
  const offerings = (blob.offerings || [])
    .filter((o): o is OwnerOffering => Boolean(o && typeof o === 'object' && str(o.id)))
    .map(normalizeOffering)
  const plans = (blob.plans || []).map(normalizePlan).filter((p): p is OwnerPlan => p !== null)
  const offeringIds = new Set(offerings.map((o) => o.id))
  const planIds = new Set(plans.map((p) => p.id))
  const seen = new Set<string>()
  const offeringPlanLinks = (blob.offeringPlanLinks || []).filter((l) => {
    if (!l || !offeringIds.has(l.offering_id) || !planIds.has(l.plan_id)) return false
    const key = `${l.offering_id}:${l.plan_id}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
  return { ...blob, offerings, plans, offeringPlanLinks }
}

export function splitDoctorNotes(notes: string | null): { bio: string; blob: Blob } {
  if (!notes) return { bio: '', blob: emptyBlob() }
  try {
    const parsed = JSON.parse(notes) as { [MARKER]?: Blob; bio?: string }
    if (parsed && typeof parsed === 'object' && parsed[MARKER]) {
      const blob = normalizeWorkspaceCatalog({ ...emptyBlob(), ...parsed[MARKER] })
      return { bio: typeof parsed.bio === 'string' ? parsed.bio : blob.bio || '', blob }
    }
  } catch {
    /* plain text notes */
  }
  return { bio: notes, blob: emptyBlob() }
}

export function joinDoctorNotes(bio: string, blob: Blob): string {
  return JSON.stringify({ bio, [MARKER]: { ...blob, bio: undefined, fdRev: crypto.randomUUID() } })
}

function missingTable(error: { message?: string; code?: string } | null) {
  const m = (error?.message || '').toLowerCase()
  return (
    error?.code === '42P01' ||
    error?.code === 'PGRST205' ||
    m.includes('does not exist') ||
    m.includes('schema cache')
  )
}

export async function loadWorkspace(
  db: SupabaseClient,
  doctorId: string,
  notes: string | null,
): Promise<{ blob: Blob; source: 'table' | 'notes' }> {
  const { data: topics, error } = await db
    .from('fd_topics')
    .select('id, doctor_id, title, description, created_at')
    .eq('doctor_id', doctorId)
    .order('created_at', { ascending: false })

  if (error && missingTable(error)) {
    const { blob } = splitDoctorNotes(notes)
    return { blob, source: 'notes' }
  }
  if (error) throw new Error(error.message)

  const [{ data: tasks }, { data: assignments }, { data: appRows }] = await Promise.all([
    db.from('fd_tasks').select('*').eq('doctor_id', doctorId).order('created_at', { ascending: false }),
    db.from('fd_task_assignments').select('*').eq('doctor_id', doctorId),
    db.from('fd_app_connections').select('*').eq('doctor_id', doctorId).maybeSingle(),
  ])

  const app = appRows
    ? {
        virtual_domain: appRows.virtual_domain,
        school_domain: appRows.school_domain,
        api_key: appRows.api_key,
        updated_at: appRows.updated_at,
      }
    : null

  const notesBlob = splitDoctorNotes(notes).blob
  const notesSignal = new Map(
    (notesBlob.assignments || []).map((a) => [a.id, a.owner_signal ?? null] as const),
  )

  return {
    source: 'table',
    blob: {
      topics: (topics || []).map((t) => ({
        id: t.id,
        owner_id: t.doctor_id,
        title: t.title,
        description: t.description,
        created_at: t.created_at,
      })),
      tasks: (tasks || []).map((t) => ({
        id: t.id,
        owner_id: t.doctor_id,
        topic_id: t.topic_id,
        title: t.title,
        description: t.description,
        due_at: t.due_at,
        priority: t.priority,
        status: t.status,
        created_at: t.created_at,
      })),
      assignments: (assignments || []).map((a) => {
        const fromCol = (a as { owner_signal?: WorkSignal | null }).owner_signal
        return {
          id: a.id,
          owner_id: a.doctor_id,
          task_id: a.task_id,
          client_id: a.patient_id,
          status: a.status,
          completed_at: a.completed_at,
          owner_signal: fromCol ?? notesSignal.get(a.id) ?? null,
        }
      }),
      app,
      smtp: notesBlob.smtp ?? null,
      audience: notesBlob.audience ?? null,
      offerings: notesBlob.offerings || [],
      offeringSections: notesBlob.offeringSections || [],
      offeringSessions: notesBlob.offeringSessions || [],
      plans: notesBlob.plans || [],
      offeringPlanLinks: notesBlob.offeringPlanLinks || [],
      topicOfferings: notesBlob.topicOfferings || {},
      googleCalendar: notesBlob.googleCalendar ?? null,
      storefront: notesBlob.storefront ?? null,
      staff: notesBlob.staff || [],
      desk: notesBlob.desk || {},
      bookings: notesBlob.bookings || [],
      sessionNotes: notesBlob.sessionNotes || [],
      intakeForms: notesBlob.intakeForms || [],
      clientHomes: notesBlob.clientHomes || [],
      practice: notesBlob.practice ?? null,
      bin: notesBlob.bin || [],
      siteOfferings: notesBlob.siteOfferings || [],
      todayQuiet: notesBlob.todayQuiet || {},
      fdRev: notesBlob.fdRev,
    },
  }
}

/**
 * Compare-and-swap write of the workspace blob. Bookings and unlock attempts come from several
 * devices at once and unlock codes must be consumed exactly once, so a write only lands
 * if the revision it read is still current; otherwise re-read and re-apply.
 * `apply` must be safe to run more than once.
 *
 * Shared NotioX doctors RLS often allows SELECT but not UPDATE for the owner JWT,
 * so this writes with the service role after the caller has authenticated.
 */
export async function mutateWorkspace<T>(
  doctorId: string,
  apply: (blob: Blob) => { result: T; changed: boolean; bio?: string },
): Promise<T> {
  const admin = getSupabaseAdmin()
  if (!admin) {
    throw new Error(
      'Saving mailbox/settings needs SUPABASE_SERVICE_ROLE_KEY on the server (owner JWT cannot update doctors).',
    )
  }

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const { data: row, error } = await admin
      .from('doctors')
      .select('notes')
      .eq('id', doctorId)
      .maybeSingle()
    if (error) throw new Error(error.message)
    if (!row) throw new Error('Could not update doctor profile (no matching row).')

    const notes = (row.notes as string | null) ?? null
    const { bio, blob } = splitDoctorNotes(notes)
    const revision = blob.fdRev
    const outcome = apply(blob)
    if (!outcome.changed) return outcome.result

    let update = admin
      .from('doctors')
      .update({ notes: joinDoctorNotes(outcome.bio ?? bio, blob) })
      .eq('id', doctorId)
    if (notes === null) update = update.is('notes', null)
    else if (revision) update = update.like('notes', `%"fdRev":"${revision}"%`)
    else update = update.not('notes', 'like', '%"fdRev":"%')

    const { data: written, error: writeError } = await update.select('id')
    if (writeError) throw new Error(writeError.message)
    if (written?.length) return outcome.result
    await new Promise((resolve) => setTimeout(resolve, 20 + Math.random() * 60))
  }
  throw new Error('The desk is busy saving. Try again.')
}

/**
 * Persist the workspace for the owner-side editors. Staff, unlock codes, desk settings,
 * bookings and the Bin are only ever changed through `mutateWorkspace`, so the stored
 * values win over whatever this request loaded earlier.
 */
export async function saveNotesBlob(
  _db: SupabaseClient,
  doctorId: string,
  bio: string,
  blob: Blob,
) {
  await mutateWorkspace(doctorId, (current) => {
    const { staff, desk, bookings, sessionNotes, intakeForms, clientHomes, practice, bin, siteOfferings, todayQuiet } = current
    Object.assign(current, blob, { staff, desk, bookings, sessionNotes, intakeForms, clientHomes, practice, bin, siteOfferings, todayQuiet })
    return { result: undefined, changed: true, bio }
  })
}

/** Current doctors.notes, for requests that write the blob more than once. */
export async function readDoctorNotes(doctorId: string, fallback: string | null): Promise<string | null> {
  const admin = getSupabaseAdmin()
  if (!admin) return fallback
  const { data, error } = await admin.from('doctors').select('notes').eq('id', doctorId).maybeSingle()
  if (error || !data) return fallback
  return (data.notes as string | null) ?? null
}

export async function insertTopic(
  db: SupabaseClient,
  doctorId: string,
  notes: string | null,
  title: string,
  description?: string,
): Promise<{ topic: OwnerTopic; source: 'table' | 'notes' }> {
  const topic: OwnerTopic = {
    id: crypto.randomUUID(),
    owner_id: doctorId,
    title,
    description: description || null,
    created_at: new Date().toISOString(),
  }
  const { error } = await db.from('fd_topics').insert({
    id: topic.id,
    doctor_id: doctorId,
    title,
    description: description || null,
    created_at: topic.created_at,
  })
  if (error && missingTable(error)) {
    const { bio, blob } = splitDoctorNotes(notes)
    blob.topics.unshift(topic)
    await saveNotesBlob(db, doctorId, bio, blob)
    return { topic, source: 'notes' }
  }
  if (error) throw new Error(error.message)
  return { topic, source: 'table' }
}

export async function insertTaskWithAssignments(
  db: SupabaseClient,
  doctorId: string,
  notes: string | null,
  input: {
    title: string
    description?: string
    priority: OwnerTask['priority']
    topicId?: string
    dueAt?: string
    clientIds: string[]
  },
): Promise<{ task: OwnerTask; assignments: OwnerTaskAssignment[]; source: 'table' | 'notes' }> {
  const task: OwnerTask = {
    id: crypto.randomUUID(),
    owner_id: doctorId,
    topic_id: input.topicId || null,
    title: input.title,
    description: input.description ?? null,
    due_at: input.dueAt ?? null,
    priority: input.priority,
    status: 'open',
    created_at: new Date().toISOString(),
  }
  const assignments: OwnerTaskAssignment[] = input.clientIds.map((clientId) => ({
    id: crypto.randomUUID(),
    owner_id: doctorId,
    task_id: task.id,
    client_id: clientId,
    status: 'pending',
    completed_at: null,
    owner_signal: null,
  }))

  const { error } = await db.from('fd_tasks').insert({
    id: task.id,
    doctor_id: doctorId,
    topic_id: task.topic_id,
    title: task.title,
    description: task.description,
    due_at: task.due_at,
    priority: task.priority,
    status: task.status,
    created_at: task.created_at,
  })

  if (error && missingTable(error)) {
    const { bio, blob } = splitDoctorNotes(notes)
    blob.tasks.unshift(task)
    blob.assignments.push(...assignments)
    await saveNotesBlob(db, doctorId, bio, blob)
    return { task, assignments, source: 'notes' }
  }
  if (error) throw new Error(error.message)

  if (assignments.length) {
    const { error: aErr } = await db.from('fd_task_assignments').insert(
      assignments.map((a) => ({
        id: a.id,
        doctor_id: doctorId,
        task_id: a.task_id,
        patient_id: a.client_id,
        status: a.status,
      })),
    )
    if (aErr) throw new Error(aErr.message)
  }
  return { task, assignments, source: 'table' }
}

export async function upsertAppConnection(
  db: SupabaseClient,
  doctorId: string,
  notes: string | null,
  conn: OwnerAppConnection,
): Promise<{ app: OwnerAppConnection; source: 'table' | 'notes' }> {
  const { error } = await db.from('fd_app_connections').upsert({
    doctor_id: doctorId,
    virtual_domain: conn.virtual_domain,
    school_domain: conn.school_domain,
    api_key: conn.api_key,
    updated_at: conn.updated_at,
  })
  if (error && missingTable(error)) {
    const { bio, blob } = splitDoctorNotes(notes)
    blob.app = conn
    await saveNotesBlob(db, doctorId, bio, blob)
    return { app: conn, source: 'notes' }
  }
  if (error) throw new Error(error.message)
  return { app: conn, source: 'table' }
}

export async function saveSmtpConfig(
  db: SupabaseClient,
  doctorId: string,
  notes: string | null,
  smtp: OwnerSmtpConfig | null,
): Promise<OwnerSmtpConfig | null> {
  const { bio, blob } = splitDoctorNotes(notes)
  blob.smtp = smtp
  await saveNotesBlob(db, doctorId, bio, blob)
  return smtp
}

/** Saves only the parts in `patch`. Everything else keeps what is stored now, so a slow save cannot bring back what was deleted meanwhile. */
export async function saveWorkspacePatch(
  _db: SupabaseClient,
  doctorId: string,
  _notes: string | null,
  patch: Partial<WorkspaceBlob>,
) {
  await mutateWorkspace(doctorId, (current) => {
    Object.assign(current, patch)
    return { result: null, changed: true }
  })
}

export async function saveAudienceConfig(
  db: SupabaseClient,
  doctorId: string,
  notes: string | null,
  audience: OwnerAudience,
): Promise<OwnerAudience> {
  const { bio, blob } = splitDoctorNotes(notes)
  blob.audience = normalizeAudience(audience)
  await saveNotesBlob(db, doctorId, bio, blob)
  return blob.audience
}

export async function updateAssignmentStatus(
  db: SupabaseClient,
  doctorId: string,
  notes: string | null,
  input: {
    assignmentId: string
    status?: AssignmentStatus
    ownerSignal?: WorkSignal | null
    clearOwnerSignal?: boolean
  },
): Promise<{ assignment: OwnerTaskAssignment; source: 'table' | 'notes' }> {
  const patch: Record<string, unknown> = {}
  if (input.status) {
    patch.status = input.status
    patch.completed_at = input.status === 'completed' ? new Date().toISOString() : null
  }
  if (input.clearOwnerSignal) patch.owner_signal = null
  else if (input.ownerSignal !== undefined) patch.owner_signal = input.ownerSignal

  const { data, error } = await db
    .from('fd_task_assignments')
    .update(patch)
    .eq('id', input.assignmentId)
    .eq('doctor_id', doctorId)
    .select('id, doctor_id, task_id, patient_id, status, completed_at, owner_signal')
    .maybeSingle()

  if (error && missingTable(error)) {
    const { bio, blob } = splitDoctorNotes(notes)
    const idx = blob.assignments.findIndex((a) => a.id === input.assignmentId)
    if (idx < 0) throw new Error('Assignment not found')
    const current = blob.assignments[idx]!
    const next: OwnerTaskAssignment = {
      ...current,
      status: input.status || current.status,
      completed_at:
        input.status === 'completed'
          ? new Date().toISOString()
          : input.status
            ? null
            : current.completed_at,
      owner_signal: input.clearOwnerSignal
        ? null
        : input.ownerSignal !== undefined
          ? input.ownerSignal
          : current.owner_signal ?? null,
    }
    blob.assignments[idx] = next
    await saveNotesBlob(db, doctorId, bio, blob)
    return { assignment: next, source: 'notes' }
  }

  if (error) {
    // Column may not exist yet — retry without owner_signal
    if (String(error.message || '').toLowerCase().includes('owner_signal')) {
      const slim = { ...patch }
      delete slim.owner_signal
      const { data: retry, error: retryErr } = await db
        .from('fd_task_assignments')
        .update(slim)
        .eq('id', input.assignmentId)
        .eq('doctor_id', doctorId)
        .select('id, doctor_id, task_id, patient_id, status, completed_at')
        .maybeSingle()
      if (retryErr) throw new Error(retryErr.message)
      if (!retry) throw new Error('Assignment not found')
      const { bio, blob } = splitDoctorNotes(notes)
      const idx = blob.assignments.findIndex((a) => a.id === input.assignmentId)
      let ownerSignal: WorkSignal | null = null
      if (input.clearOwnerSignal) ownerSignal = null
      else if (input.ownerSignal !== undefined) ownerSignal = input.ownerSignal
      else if (idx >= 0) ownerSignal = blob.assignments[idx]?.owner_signal ?? null
      if (idx >= 0 || input.ownerSignal !== undefined || input.clearOwnerSignal) {
        if (idx >= 0) {
          blob.assignments[idx] = {
            ...blob.assignments[idx]!,
            status: (retry.status as AssignmentStatus) || blob.assignments[idx]!.status,
            completed_at: retry.completed_at,
            owner_signal: ownerSignal,
          }
        }
        await saveNotesBlob(db, doctorId, bio, blob)
      }
      return {
        assignment: {
          id: retry.id,
          owner_id: retry.doctor_id,
          task_id: retry.task_id,
          client_id: retry.patient_id,
          status: retry.status as AssignmentStatus,
          completed_at: retry.completed_at,
          owner_signal: ownerSignal,
        },
        source: 'table',
      }
    }
    throw new Error(error.message)
  }
  if (!data) throw new Error('Assignment not found')

  return {
    assignment: {
      id: data.id,
      owner_id: data.doctor_id,
      task_id: data.task_id,
      client_id: data.patient_id,
      status: data.status as AssignmentStatus,
      completed_at: data.completed_at,
      owner_signal: (data as { owner_signal?: WorkSignal | null }).owner_signal ?? null,
    },
    source: 'table',
  }
}

export function newApiKey() {
  const bytes = new Uint8Array(18)
  crypto.getRandomValues(bytes)
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
  return `fd_${hex}`
}

export const DEFAULT_VIRTUAL_DOMAIN = 'notiox-frontdesk.vercel.app'
