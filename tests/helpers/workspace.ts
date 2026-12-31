import type { startFrontDesk } from './front-desk'

/** What is saved for an owner right now. */
export async function workspaceOf(desk: Awaited<ReturnType<typeof startFrontDesk>>, doctorId: string) {
  const [row] = await desk.sql('select notes from public.doctors where id = $1', [doctorId])
  return JSON.parse(row.notes).__nxfd__
}
