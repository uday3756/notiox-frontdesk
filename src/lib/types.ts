export type OwnerRole =
  | 'coach'
  | 'adhd_trainer'
  | 'mental_health_doctor'
  | 'ugc_creator'
  | 'other'

export type ClientStatus = 'active' | 'inactive' | 'invited' | 'churned'

export type TaskPriority = 'low' | 'medium' | 'high'
export type TaskStatus = 'open' | 'in_progress' | 'done' | 'cancelled'
export type AssignmentStatus = 'pending' | 'in_progress' | 'completed' | 'skipped'

export type WorkSignal = 'on_track' | 'needs_attention' | 'at_risk'

export type AudienceKind = 'client' | 'patient' | 'student' | 'member' | 'custom'

export interface OwnerAudience {
  kind: AudienceKind
  singular?: string
  plural?: string
}

export type CodeType = 'promo' | 'referral' | 'invite'

export type CampaignStatus =
  | 'draft'
  | 'tested'
  | 'sending'
  | 'sent'
  | 'failed'
  | 'cancelled'

export interface Owner {
  id: string
  email: string
  full_name: string | null
  role: OwnerRole
  brand_name: string | null
  brand_logo_url: string | null
  custom_domain: string | null
  custom_domain_verified: boolean
  // `{}` rather than `unknown`: server functions reject `unknown` as unserializable.
  settings: Record<string, {} | null>
}

export interface OwnerClient {
  id: string
  owner_id: string
  email: string
  full_name: string | null
  status: ClientStatus
  code_id: string | null
  notes: string | null
  tags: string[]
  last_active_at: string | null
  created_at: string
}

export interface OwnerCode {
  id: string
  owner_id: string
  code: string
  label: string | null
  code_type: CodeType
  max_uses: number | null
  use_count: number
  active: boolean
  expires_at: string | null
  created_at: string
}

export interface OwnerTopic {
  id: string
  owner_id: string
  title: string
  description: string | null
  created_at: string
  /** Offering this subject's assignments belong to, if any. */
  offering_id?: string | null
}

export interface OwnerTask {
  id: string
  owner_id: string
  topic_id: string | null
  title: string
  description: string | null
  due_at: string | null
  priority: TaskPriority
  status: TaskStatus
  created_at: string
}

export interface OwnerAppConnection {
  virtual_domain: string
  school_domain: string | null
  api_key: string
  updated_at: string
}

/** Per-owner mailbox. Password stays server-side; UI never receives `pass`. */
export interface OwnerSmtpConfig {
  host: string
  port: number
  secure: boolean
  user: string
  pass: string
  from: string
}

/**
 * Where this owner's storefront lives on Notio Teams (`/sandbox/:slug`, `/s/:slug`),
 * plus the domain settings Front Desk owns on the owner's behalf.
 *
 * `customDomain` is what the owner wants to serve the site on. Front Desk records
 * the request; DNS + Vercel domain attachment is done in Back Office, so this is a
 * pending request until `customDomainVerified` flips.
 */
export interface OwnerStorefrontLink {
  ownerSlug: string
  lastPublishedAt: string | null
  customDomain?: string | null
  customDomainVerified?: boolean
  /** Subdomain of the Front Desk virtual domain, e.g. `clinic` → clinic.desk.example.com */
  virtualSubdomain?: string | null
  /** Google Analytics ID saved with the draft; '' means cleared. */
  gaMeasurementId?: string
  /** The ID that was live at the last publish. */
  publishedGaMeasurementId?: string
  /** When the website draft was last saved. Tells whether unsaved changes kept in a browser still fit it. */
  draftSavedAt?: string
}

/** Resolved domain state handed to the builder's Site Settings panel. */
export interface StorefrontDomains {
  /** Notio Teams origin serving the site today. */
  providerHost: string
  /** Free subdomain on the Front Desk virtual domain, if one is assigned. */
  virtualDomain: string | null
  virtualSubdomain: string
  virtualHost: string
  /** Owner-requested custom domain. */
  customDomain: string | null
  customDomainVerified: boolean
  /** DNS target the owner must point a CNAME at. */
  cnameTarget: string
}


export interface OwnerSmtpPublic {
  host: string
  port: number
  secure: boolean
  user: string
  from: string
  configured: boolean
  hasPass: boolean
}

/** draft: only the owner. private: anyone with the link. public: also on the website. */
export type OfferingVisibility = 'draft' | 'private' | 'public'

export type OfferingKind = 'class' | 'session' | 'meeting' | 'program' | 'other'

export interface OwnerOffering {
  id: string
  owner_id: string
  title: string
  description: string | null
  kind: OfferingKind
  image_url: string | null
  /** Extra images shown after the cover image. */
  gallery_urls: string[]
  /** Independent of `kind`: any kind of offering can be run one client at a time. */
  is_one_to_one: boolean
  mode: OfferingMode
  /** Where an onsite offering happens. Sessions keep their own `location`. */
  place: string | null
  /** Required when `mode` is `online`. Sessions keep their own `meeting_url`. */
  online_url: string | null
  /** Owner-chosen reference code, unique among the owner's offerings (case-insensitive). */
  offering_code: string | null
  /** Calendar dates as YYYY-MM-DD, no time zone. */
  starts_on: string | null
  ends_on: string | null
  term: OfferingTerm | null
  /** Offerings saved before this existed are public. */
  visibility: OfferingVisibility
  created_at: string
  updated_at: string
}

export type OfferingMode = 'onsite' | 'online'

/** `monthly` = recurs every month; `fixed` = runs for a fixed term. */
export type OfferingTerm = 'monthly' | 'fixed'

export interface OwnerPlanPrice {
  /** Major currency units, same as the storefront offering price. */
  amount: number
  /** ISO 4217 code, e.g. INR. */
  currency: string
}

/** A plan is owned by the owner, not an offering; offerings attach plans via OwnerOfferingPlanLink. */
export interface OwnerPlan {
  id: string
  owner_id: string
  name: string
  price: OwnerPlanPrice
  created_at: string
  updated_at: string
}

export interface OwnerOfferingPlanLink {
  offering_id: string
  plan_id: string
  created_at: string
}

export interface OwnerOfferingSection {
  id: string
  offering_id: string
  title: string
  description: string | null
  created_at: string
}

export interface OwnerOfferingSession {
  id: string
  offering_id: string
  section_id: string | null
  title: string
  starts_at: string
  ends_at: string | null
  location: string | null
  meeting_url: string | null
  google_event_id: string | null
  created_at: string
}

export interface GoogleCalendarConnection {
  access_token: string
  refresh_token: string | null
  expiry: number
  email: string | null
}

export interface GoogleCalendarPublic {
  connected: boolean
  email: string | null
}

export interface OwnerTaskAssignment {
  id: string
  owner_id: string
  task_id: string
  client_id: string
  status: AssignmentStatus
  completed_at: string | null
  /** Owner override; null/undefined means use computed signal */
  owner_signal?: WorkSignal | null
}

export interface EmailCampaign {
  id: string
  owner_id: string
  subject: string
  body_html: string
  body_text: string | null
  extra_content: string | null
  status: CampaignStatus
  recipient_mode: 'all' | 'selected'
  recipient_client_ids: string[]
  test_sent_at: string | null
  test_to_email: string | null
  sent_at: string | null
}

export interface DashboardInsights {
  totalClients: number
  activeClients: number
  invitedClients: number
  inactiveClients: number
  taskCompletionRate: number
  openTasks: number
  completedAssignments: number
  totalAssignments: number
  activeCodes: number
  /** Users who joined via this owner’s referral code and purchased premium (any user type). */
  premiumPurchases: number
  revenuePlaceholder: {
    mtdCents: number
    currency: string
    note: string
  }
}

export const ROLE_LABELS: Record<OwnerRole, string> = {
  coach: 'Coach',
  adhd_trainer: 'ADHD trainer',
  mental_health_doctor: 'Mental health doctor',
  ugc_creator: 'UGC content creator',
  other: 'Other',
}
