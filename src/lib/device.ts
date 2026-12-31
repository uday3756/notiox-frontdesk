/** Browser-only state for a shared front desk device. */

import type { DeskMode } from '~/lib/desk'

const DEVICE_KEY = 'fd-desk-device'
const MODE_KEY = 'fd-desk-mode'
const ACTIVITY_KEY = 'fd-desk-last-active'

function read(key: string) {
  return typeof window === 'undefined' ? null : window.localStorage.getItem(key)
}

export const getDeviceToken = () => read(DEVICE_KEY)
export const setDeviceToken = (token: string) => window.localStorage.setItem(DEVICE_KEY, token)
export const clearDeviceToken = () => window.localStorage.removeItem(DEVICE_KEY)

/** A shared desk goes back to its PIN screen rather than the password form. */
export const signInPath = () => (getDeviceToken() ? '/lock' : '/login')

export const getStoredMode = (): DeskMode => (read(MODE_KEY) === 'desk' ? 'desk' : 'admin')
export const setStoredMode = (mode: DeskMode) => window.localStorage.setItem(MODE_KEY, mode)

export const getLastActivity = () => Number(read(ACTIVITY_KEY)) || 0
export const markActivity = () => window.localStorage.setItem(ACTIVITY_KEY, String(Date.now()))
