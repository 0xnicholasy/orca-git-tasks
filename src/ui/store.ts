// A small store: one object, patched in place, read by React through `useStore`.
import { useSyncExternalStore } from 'react'

export type Store<S> = {
  get(): S
  set(patch: Partial<S> | ((state: S) => Partial<S>)): void
  subscribe(listener: () => void): () => void
}

export function createStore<S extends object>(initial: S): Store<S> {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    get: () => state,
    set(patch) {
      const next = typeof patch === 'function' ? patch(state) : patch
      if ((Object.keys(next) as (keyof S)[]).every((key) => Object.is(next[key], state[key]))) return
      state = { ...state, ...next }
      for (const listener of listeners) listener()
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    }
  }
}

export function useStore<S extends object>(store: Store<S>): S {
  return useSyncExternalStore(store.subscribe, store.get)
}

/** Orca closes a hidden panel's page, so what the person set is saved as it changes. */
const SAVE_DELAY_MS = 150

/**
 * Saves `pick(state)` under `key` in the plugin's storage a moment after it changes, and at once when
 * the page is about to close. Call it after the saved value was read back into the store.
 */
export function saveOnChange<S extends object>(store: Store<S>, key: string, pick: (state: S) => unknown): void {
  let saved = JSON.stringify(pick(store.get()))
  let timer: ReturnType<typeof setTimeout> | null = null
  const save = () => {
    if (timer) clearTimeout(timer)
    timer = null
    const value = pick(store.get())
    const text = JSON.stringify(value)
    if (text === saved) return
    saved = text
    orca.storage.set(key, JSON.parse(text)).catch((reason: unknown) => {
      // Tried again on the next change.
      saved = ''
      console.error(`Could not save ${key}: ${message(reason)}`)
    })
  }
  store.subscribe(() => {
    timer ??= setTimeout(save, SAVE_DELAY_MS)
  })
  window.addEventListener('pagehide', save)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') save()
  })
}

/** A plain object read back from storage, or an empty one for anything else. */
export function savedObject(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

/** The entries of a saved record whose values pass `check`. */
export function savedRecord<T>(value: unknown, check: (entry: unknown) => entry is T): Record<string, T> {
  return Object.fromEntries(Object.entries(savedObject(value)).filter((entry): entry is [string, T] => check(entry[1])))
}

export const isString = (value: unknown): value is string => typeof value === 'string'
export const isNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value)
export const isBoolean = (value: unknown): value is boolean => typeof value === 'boolean'

/** A rejected request can carry any thrown value. */
export function message(reason: unknown): string {
  // An error made in another frame is not an instance of this page's Error.
  const text = (reason as { message?: unknown } | null)?.message
  return typeof text === 'string' ? text : String(reason)
}
