import type { OwnerOffering, OwnerOfferingSession } from '~/lib/types'

/** Practice records stored on the owner workspace: notes, intake, and client home links. */

export interface SessionNote {
  id: string
  client_id: string
  body: string
  private: boolean
  created_at: string
  created_by: { role: 'owner' | 'staff'; name: string }
}

export interface IntakeQuestion {
  id: string
  prompt: string
}

export interface IntakeForm {
  token: string
  client_id: string
  questions: IntakeQuestion[]
  sent_at: string
  submitted_at: string | null
  answers: Record<string, string> | null
}

export interface ClientHomeLink {
  token: string
  client_id: string
  created_at: string
}

export interface PracticeSettings {
  remindersEnabled?: boolean
  intakeQuestions?: IntakeQuestion[]
}

export const DEFAULT_INTAKE_QUESTIONS: IntakeQuestion[] = [
  { id: 'reason', prompt: 'What would you like help with?' },
  { id: 'history', prompt: 'Anything we should know before the first session?' },
  { id: 'access', prompt: 'Any access needs for the session?' },
]

export function intakeQuestions(settings?: PracticeSettings | null): IntakeQuestion[] {
  const questions = (settings?.intakeQuestions || []).filter((q) => q.prompt.trim())
  return questions.length ? questions : DEFAULT_INTAKE_QUESTIONS
}

export function remindersOn(settings?: PracticeSettings | null) {
  return settings?.remindersEnabled !== false
}

/** Where a visit is, for the person who booked it. */
export function visitPlace(offering: OwnerOffering | undefined, session: OwnerOfferingSession | undefined) {
  if (session?.meeting_url) return session.meeting_url
  if (offering?.mode === 'online') return offering.online_url || 'Online'
  return session?.location || offering?.place || 'The practice will confirm the place.'
}

export type VisitMail = 'reminder' | 'confirmed' | 'declined'

/** The email about one visit. Times are in the owner's time zone, never the server's. */
export function visitMail(
  about: VisitMail,
  visit: { brand: string; offering: string; startsAt: string | null; place: string; timeZone?: string },
) {
  let when = 'Time to be confirmed'
  if (visit.startsAt) {
    const at = new Date(visit.startsAt)
    const show = (timeZone?: string) => at.toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone })
    try {
      when = show(visit.timeZone)
    } catch {
      when = show()
    }
  }
  const what = [`Session: ${visit.offering}`, `When: ${when}`]
  if (about === 'declined') {
    return {
      subject: `Your request to ${visit.brand}`,
      lines: [`${visit.brand} cannot offer you this place`, ...what, 'Reply to this email if you would like to find another time.'],
    }
  }
  return {
    subject: about === 'confirmed' ? `Confirmed by ${visit.brand}` : `Reminder from ${visit.brand}`,
    lines: [about === 'confirmed' ? `${visit.brand} has confirmed your place` : `${visit.brand} reminder`, ...what, `Where: ${visit.place}`],
  }
}
