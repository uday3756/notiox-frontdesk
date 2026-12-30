import { createServerFn } from '@tanstack/react-start'
import { z } from 'zod'
import { requestResetCode, resetPasswordWithCode } from '~/server/password-reset'
import { welcomeOwnerOnce } from '~/server/welcome'

const email = z.string().trim().max(254).email()

/** Public. Says the same thing for every address. */
export const requestPasswordCode = createServerFn({ method: 'POST' })
  .validator(z.object({ email }))
  .handler(({ data }) => requestResetCode(data.email))

/** Public. The code from the email is the key. */
export const resetPassword = createServerFn({ method: 'POST' })
  .validator(z.object({ email, code: z.string().max(20), password: z.string().max(200) }))
  .handler(({ data }) => resetPasswordWithCode(data))

/** Called after an owner signs in. Sends the welcome email the first time only. */
export const welcomeNewOwner = createServerFn({ method: 'POST' })
  .validator(z.object({ accessToken: z.string().min(10) }))
  .handler(({ data }) => welcomeOwnerOnce(data.accessToken))
