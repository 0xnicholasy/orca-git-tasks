// A dropdown menu in Orca's style. Pages let one narrow menu hold long lists (projects, repos).
import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import type { IconType } from 'react-icons'
import { LuCheck, LuChevronLeft, LuChevronRight } from 'react-icons/lu'
import { IconButton } from './controls'

const Close = createContext<() => void>(() => {})

const GAP = 4
const EDGE = 8

export function MenuButton({
  icon,
  label,
  active = false,
  popup = 'menu',
  children
}: {
  icon: IconType
  label: string
  /** Marks the button: something chosen in this menu changes what the list shows. */
  active?: boolean
  /** `dialog` for something to read instead of a list of choices. */
  popup?: 'menu' | 'dialog'
  children: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  const close = () => {
    setOpen(false)
    button.current?.focus()
  }
  return (
    <>
      <IconButton
        ref={button}
        icon={icon}
        label={label}
        active={active}
        aria-haspopup={popup}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      />
      {open ? (
        <Close value={close}>
          <Surface anchor={button} label={label} popup={popup} onLeave={() => setOpen(false)} onClose={close}>
            {children}
          </Surface>
        </Close>
      ) : null}
    </>
  )
}

function Surface({
  anchor,
  label,
  popup,
  onLeave,
  onClose,
  children
}: {
  anchor: React.RefObject<HTMLButtonElement | null>
  label: string
  popup: 'menu' | 'dialog'
  onLeave: () => void
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const menu = ref.current
    const from = anchor.current
    if (!menu || !from) return
    const place = () => {
      const box = from.getBoundingClientRect()
      menu.style.top = `${box.bottom + GAP}px`
      menu.style.maxHeight = `${window.innerHeight - box.bottom - GAP - EDGE}px`
      menu.style.right = `${Math.max(EDGE, Math.min(window.innerWidth - box.right, window.innerWidth - menu.offsetWidth - EDGE))}px`
    }
    place()
    if (popup === 'dialog') menu.focus()
    window.addEventListener('resize', place)
    return () => window.removeEventListener('resize', place)
  }, [anchor, popup])

  useEffect(() => {
    const outside = (event: Event) => {
      const target = event.target as Node
      if (!ref.current?.contains(target) && !anchor.current?.contains(target)) onLeave()
    }
    document.addEventListener('pointerdown', outside)
    // Focus moved to Orca itself.
    window.addEventListener('blur', onLeave)
    return () => {
      document.removeEventListener('pointerdown', outside)
      window.removeEventListener('blur', onLeave)
    }
  }, [anchor, onLeave])

  return (
    <div ref={ref} className={popup === 'dialog' ? 'menu is-dialog' : 'menu'} role={popup} aria-label={label} tabIndex={-1} onKeyDown={(event) => menuKeys(event, onClose)}>
      {children}
    </div>
  )
}

function menuKeys(event: KeyboardEvent<HTMLDivElement>, close: () => void): void {
  const items = [...event.currentTarget.querySelectorAll<HTMLElement>('[role^=menuitem]')]
  const at = items.indexOf(document.activeElement as HTMLElement)
  const go = (to: number) => items[(to + items.length) % items.length]?.focus()
  if (event.key === 'Escape' || event.key === 'Tab') close()
  else if (event.key === 'ArrowDown') go(at + 1)
  else if (event.key === 'ArrowUp') go(at < 0 ? -1 : at - 1)
  else if (event.key === 'Home') go(0)
  else if (event.key === 'End') go(-1)
  else if (event.key === 'ArrowRight' && items[at]?.dataset.menuOpens !== undefined) items[at].click()
  else if (event.key === 'ArrowLeft') event.currentTarget.querySelector<HTMLElement>('[data-menu-back]')?.click()
  else return
  event.preventDefault()
  event.stopPropagation()
}

/** Focuses the chosen item, or the first one, when a menu page shows. */
export function MenuPage({ children }: { children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = ref.current
    const target = root?.querySelector<HTMLElement>('[role=menuitemradio][aria-checked=true]') ?? root?.querySelector<HTMLElement>('[role^=menuitem]:not([data-menu-back])')
    target?.focus()
  }, [])
  return (
    <div ref={ref} className="menu-page">
      {children}
    </div>
  )
}

export function MenuGroup({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div role="group" aria-label={label} className="menu-group">
      <div className="menu-label" aria-hidden="true">
        {label}
      </div>
      {children}
    </div>
  )
}

export function MenuSeparator() {
  return <div role="separator" className="menu-separator" />
}

/** One of several choices; choosing closes the menu. */
export function MenuRadio({ checked, hint, onSelect, children }: { checked: boolean; hint?: string | undefined; onSelect: () => void; children: ReactNode }) {
  const close = useContext(Close)
  return (
    <button
      type="button"
      role="menuitemradio"
      aria-checked={checked}
      tabIndex={-1}
      className="menu-item"
      onClick={() => {
        onSelect()
        close()
      }}
    >
      <span className="menu-mark">{checked ? <LuCheck aria-hidden="true" /> : null}</span>
      <span className="menu-text">{children}</span>
      {hint ? <span className="menu-hint">{hint}</span> : null}
    </button>
  )
}

/** On or off; the menu stays open so several can be changed. */
export function MenuCheck({ checked, note, problem = false, onToggle, children }: { checked: boolean; note?: string; problem?: boolean; onToggle: () => void; children: ReactNode }) {
  return (
    <button type="button" role="menuitemcheckbox" aria-checked={checked} tabIndex={-1} className="menu-item" onClick={onToggle}>
      <span className="menu-mark">{checked ? <LuCheck aria-hidden="true" /> : null}</span>
      <span className="menu-text">
        {children}
        {note ? <span className={problem ? 'menu-note bad' : 'menu-note'}>{note}</span> : null}
      </span>
    </button>
  )
}

/** Opens another page of the same menu. */
export function MenuOpens({ value, problem = false, onSelect, children }: { value: string; problem?: boolean; onSelect: () => void; children: ReactNode }) {
  return (
    <button type="button" role="menuitem" data-menu-opens="" tabIndex={-1} className="menu-item" onClick={onSelect}>
      <span className="menu-mark" />
      <span className="menu-text">{children}</span>
      <span className={problem ? 'menu-hint bad' : 'menu-hint'}>{value}</span>
      <LuChevronRight aria-hidden="true" className="menu-chevron" />
    </button>
  )
}

export function MenuBack({ onSelect, children }: { onSelect: () => void; children: ReactNode }) {
  return (
    <button type="button" role="menuitem" data-menu-back="" tabIndex={-1} className="menu-item menu-back" onClick={onSelect}>
      <span className="menu-mark">
        <LuChevronLeft aria-hidden="true" />
      </span>
      <span className="menu-text">{children}</span>
    </button>
  )
}
