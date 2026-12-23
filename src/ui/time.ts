import { useEffect, useState } from 'react'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** "now", "47m", "3h", "27d", "2y"; empty when the time is unknown (0). */
export function shortAge(at: number, now: number): string {
  if (at <= 0) return ''
  const past = Math.max(0, now - at)
  if (past < MINUTE) return 'now'
  if (past < HOUR) return `${Math.floor(past / MINUTE)}m`
  if (past < DAY) return `${Math.floor(past / HOUR)}h`
  if (past < 365 * DAY) return `${Math.floor(past / DAY)}d`
  return `${Math.floor(past / (365 * DAY))}y`
}

/** "just now", "47m ago": for use inside a sentence. */
export function agoLabel(at: number, now: number): string {
  const age = shortAge(at, now)
  return age === 'now' ? 'just now' : `${age} ago`
}

export function fullDate(at: number): string {
  return at > 0 ? new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' }) : ''
}

const CLOCK_MS = 30_000

/** The current time, moved every half minute while the page shows. */
export function useNow(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState !== 'hidden') setNow(Date.now())
    }
    const timer = setInterval(tick, CLOCK_MS)
    document.addEventListener('visibilitychange', tick)
    return () => {
      clearInterval(timer)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [])
  return now
}
