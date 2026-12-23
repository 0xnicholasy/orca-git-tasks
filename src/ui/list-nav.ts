// Arrow keys over a list of sections and rows, as in Orca's sidebar. One item is in the tab order at
// a time; Up, Down, Home and End move, Left and Right fold a section or step into a row's actions.
import { useEffect, useRef, type RefObject } from 'react'

const ITEM = '[data-nav]'

export function useListNav(ref: RefObject<HTMLElement | null>): void {
  useFocusKept(ref)

  // After every render: exactly one item can be tabbed to, the last one that had focus if it is still here.
  useEffect(() => {
    const items = [...(ref.current?.querySelectorAll<HTMLElement>(ITEM) ?? [])]
    const active = items.find((item) => item === document.activeElement) ?? items.find((item) => item.tabIndex === 0 && item.dataset.navSet) ?? items[0]
    for (const item of items) {
      item.tabIndex = item === active ? 0 : -1
      item.dataset.navSet = '1'
    }
  })

  useEffect(() => {
    const root = ref.current
    if (!root) return
    const go = (target: HTMLElement | undefined | null) => {
      if (!target) return
      for (const item of root.querySelectorAll<HTMLElement>(ITEM)) item.tabIndex = item === target ? 0 : -1
      target.focus()
      target.scrollIntoView?.({ block: 'nearest' })
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
      const from = event.target as HTMLElement
      const items = [...root.querySelectorAll<HTMLElement>(ITEM)]
      const row = from.closest('[data-nav-row]')
      const current = from.matches(ITEM) ? from : (row?.querySelector<HTMLElement>(ITEM) ?? null)
      if (!current) return
      const at = items.indexOf(current)
      const actions = row ? [...row.querySelectorAll<HTMLElement>('[data-row-action]')] : []
      const action = actions.indexOf(from)
      let handled = true
      if (event.key === 'ArrowDown') go(items[at + 1])
      else if (event.key === 'ArrowUp') {
        if (at === 0) document.querySelector<HTMLElement>('[data-search]')?.focus()
        else go(items[at - 1])
      } else if (event.key === 'Home') go(items[0])
      else if (event.key === 'End') go(items.at(-1))
      else if (event.key === 'ArrowRight') {
        if (action < 0 && current.getAttribute('aria-expanded') === 'false') current.click()
        else if (actions[action + 1]) actions[action + 1]!.focus()
        else handled = false
      } else if (event.key === 'ArrowLeft') {
        if (action > 0) actions[action - 1]!.focus()
        else if (action === 0) current.focus()
        else if (current.getAttribute('aria-expanded') === 'true') current.click()
        else go(items.slice(0, at).findLast((item) => item.hasAttribute('aria-expanded')))
      } else handled = false
      if (handled) event.preventDefault()
    }
    const onFocus = (event: FocusEvent) => {
      const target = event.target as HTMLElement
      if (!target.matches(ITEM)) return
      for (const item of root.querySelectorAll<HTMLElement>(ITEM)) item.tabIndex = item === target ? 0 : -1
    }
    root.addEventListener('keydown', onKey)
    root.addEventListener('focusin', onFocus)
    return () => {
      root.removeEventListener('keydown', onKey)
      root.removeEventListener('focusin', onFocus)
    }
  }, [ref])
}

/**
 * When the control with keyboard focus goes away or is disabled by its own action, focus moves on to
 * its row, else to `home` or the list item in the tab order there, instead of being lost to the page.
 */
export function useFocusKept(home: RefObject<HTMLElement | null>): void {
  const last = useRef<{ control: HTMLElement; row: Element | null } | null>(null)

  useEffect(() => {
    const onIn = (event: FocusEvent) => {
      const control = event.target as HTMLElement
      last.current = control.matches(':focus-visible') ? { control, row: control.closest('[data-nav-row]') } : null
    }
    document.addEventListener('focusin', onIn)
    return () => document.removeEventListener('focusin', onIn)
  }, [])

  useEffect(() => {
    const lost = last.current
    if (!lost || (lost.control.isConnected && !lost.control.matches(':disabled'))) return
    const active = document.activeElement
    if (active && active !== document.body && active !== lost.control) return
    last.current = null
    const row = lost.row?.isConnected ? lost.row.querySelector<HTMLElement>(ITEM) : null
    const target = row ?? home.current?.querySelector<HTMLElement>(`${ITEM}[tabindex="0"]`) ?? home.current
    target?.focus({ preventScroll: true })
  })
}

/** `/` jumps to the search field from anywhere that is not a text field. */
export function useSearchKey(): void {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== '/' || event.metaKey || event.ctrlKey || event.altKey) return
      if ((event.target as HTMLElement).closest?.('input, textarea, [role=menu]')) return
      const field = document.querySelector<HTMLInputElement>('[data-search]')
      if (!field) return
      event.preventDefault()
      field.focus()
      field.select()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])
}
