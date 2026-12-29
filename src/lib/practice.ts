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
