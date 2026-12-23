// Buttons, the search field, tabs, sections and rows, sized and coloured as in Orca's sidebar.
import { useId, type ComponentProps, type KeyboardEvent, type ReactNode } from 'react'
import type { IconType } from 'react-icons'
import { LuChevronRight, LuCircleAlert, LuLoaderCircle, LuSearch, LuTriangleAlert, LuX } from 'react-icons/lu'
import { fullDate, shortAge } from './time'

export type Tone = 'muted' | 'ok' | 'warn' | 'bad' | 'working' | 'question' | 'accent'

const cx = (...names: (string | false | null | undefined)[]) => names.filter(Boolean).join(' ')

export function Spinner({ label }: { label?: string }) {
  return <LuLoaderCircle className="spin" {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })} />
}

/** An icon with a name: read out, and shown as a tooltip after a moment. */
export function IconButton({
  icon: Icon,
  label,
  active = false,
  busy = false,
  className,
  ...rest
}: { icon: IconType; label: string; active?: boolean; busy?: boolean } & Omit<ComponentProps<'button'>, 'children'>) {
  return (
    <button type="button" aria-label={label} data-tip={label} aria-busy={busy || undefined} className={cx('icon-button', active && 'is-active', className)} {...rest}>
      {busy ? <Spinner /> : <Icon aria-hidden="true" />}
    </button>
  )
}

export function Button({
  variant = 'outline',
  icon: Icon,
  busy = false,
  tip,
  className,
  children,
  ...rest
}: { variant?: 'primary' | 'outline' | 'ghost'; icon?: IconType; busy?: boolean; tip?: string } & ComponentProps<'button'>) {
  return (
    <button type="button" className={cx('button', variant, className)} data-tip={tip} {...rest}>
      {busy ? <Spinner /> : Icon ? <Icon aria-hidden="true" /> : null}
      <span className="button-text">{children}</span>
    </button>
  )
}

export function SearchField({ label, placeholder, value, onChange }: { label: string; placeholder: string; value: string; onChange: (value: string) => void }) {
  const keys = (event: KeyboardEvent<HTMLInputElement>) => {
    // An input method is using the arrows and Escape to pick a word.
    if (event.nativeEvent.isComposing) return
    if (event.key === 'Escape' && value) {
      event.preventDefault()
      onChange('')
    } else if (event.key === 'ArrowDown') {
      event.preventDefault()
      document.querySelector<HTMLElement>('[data-nav]')?.focus()
    }
  }
  return (
    <div className="search">
      <LuSearch aria-hidden="true" />
      <input
        type="text"
        data-search=""
        aria-label={label}
        placeholder={placeholder}
        value={value}
        spellCheck={false}
        autoComplete="off"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={keys}
      />
      {value ? (
        <button
          type="button"
          className="search-clear"
          aria-label="Clear search"
          onClick={(event) => {
            onChange('')
            event.currentTarget.parentElement?.querySelector('input')?.focus()
          }}
        >
          <LuX aria-hidden="true" />
        </button>
      ) : null}
    </div>
  )
}

export function Tabs<T extends string>({ label, value, options, onChange, panelId }: { label: string; value: T; options: readonly { value: T; label: string; count?: number; unread?: number }[]; onChange: (value: T) => void; panelId: string }) {
  const keys = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    event.preventDefault()
    const at = options.findIndex((option) => option.value === value)
    const next = options[(at + step + options.length) % options.length]!
    onChange(next.value)
    event.currentTarget.querySelector<HTMLElement>(`[data-tab="${next.value}"]`)?.focus()
  }
  return (
    <div className="tabs" role="tablist" aria-label={label} onKeyDown={keys}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          id={`${panelId}-${option.value}`}
          data-tab={option.value}
          aria-selected={option.value === value}
          aria-controls={panelId}
          tabIndex={option.value === value ? 0 : -1}
          className="tab"
          onClick={() => onChange(option.value)}
        >
          {option.label}
          {option.count === undefined ? null : <span className="count">{option.count}</span>}
          {option.unread ? <UnreadDot label={`${option.unread} new`} /> : null}
        </button>
      ))}
    </div>
  )
}

/** A filter that is on, with a button that turns it off. */
export function Chip({ label, onRemove, children }: { label: string; onRemove: () => void; children: ReactNode }) {
  return (
    <span className="chip">
      <span className="truncate">{children}</span>
      <button type="button" aria-label={label} data-tip={label} onClick={onRemove}>
        <LuX aria-hidden="true" />
      </button>
    </span>
  )
}

/** A foldable section whose header stays in view while its rows scroll. */
export function Section({
  title,
  leading,
  extra,
  action,
  tip,
  current = false,
  open,
  onToggle,
  children
}: {
  title: string
  leading?: ReactNode
  /** Counts and marks, on the right. */
  extra?: ReactNode
  /** A control shown at the right while the header is hovered or has focus. */
  action?: ReactNode
  tip?: string
  /** The marked row is folded away in here. */
  current?: boolean
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  const id = useId()
  return (
    <section className="section" aria-labelledby={`${id}-title`}>
      <div className={cx('section-header', current && 'is-current')} data-nav-row="">
        <button type="button" data-nav="" className="section-toggle" aria-expanded={open} aria-controls={id} data-tip={tip} onClick={onToggle}>
          <LuChevronRight aria-hidden="true" className="chevron" />
          {leading}
          <span id={`${id}-title`} className="section-title truncate">
            {title}
          </span>
          {extra ? <span className="section-extra">{extra}</span> : null}
        </button>
        {action ? <span className="hover-actions">{action}</span> : null}
      </div>
      <div id={id} hidden={!open}>
        {open ? children : null}
      </div>
    </section>
  )
}

/**
 * One item: a state icon, a title with its age, and up to two quiet lines. The whole row opens it; its
 * actions take the place of the age while the row is hovered or has focus.
 */
export function Row({
  id,
  icon,
  title,
  strong = false,
  at,
  now,
  current = false,
  actions,
  trailing,
  onOpen,
  children
}: {
  id: string
  icon: ReactNode
  title: string
  strong?: boolean
  at: number
  now: number
  current?: boolean
  actions?: ReactNode
  /** Sits at the end of the row's second line, over the row's own click area. */
  trailing?: ReactNode
  onOpen: () => void
  children?: ReactNode
}) {
  const age = shortAge(at, now)
  return (
    <li className={cx('row', current && 'is-current', !!trailing && 'has-trailing')} data-nav-row="" data-row={id}>
      <button type="button" data-nav="" className="row-main" aria-current={current || undefined} onClick={onOpen}>
        <span className="row-icon">{icon}</span>
        <span className="row-body">
          <span className="row-top">
            <span className={cx('row-title truncate', strong && 'is-strong')}>{title}</span>
            {age ? (
              <span className="row-age" data-tip={fullDate(at)}>
                {age}
              </span>
            ) : null}
          </span>
          {children}
        </span>
      </button>
      {actions ? <span className="hover-actions">{actions}</span> : null}
      {trailing ? <span className="row-trailing">{trailing}</span> : null}
    </li>
  )
}

export function RowAction(props: ComponentProps<typeof IconButton>) {
  return <IconButton data-row-action="" tabIndex={-1} {...props} className={cx('small', props.className)} />
}

/** The mark on something new since the person last looked; pressing it marks the item read. */
export function UnreadDot({ label, onClick }: { label: string; onClick?: () => void }) {
  if (!onClick) return <span className="unread" role="img" aria-label={label} data-tip={label} />
  return (
    <button type="button" className="unread-button" data-row-action="" tabIndex={-1} aria-label={label} data-tip={label} onClick={onClick}>
      <span className="unread" />
    </button>
  )
}

/** A short state in words with its icon, such as "Checks failing". */
export function StateText({ icon: Icon, tone, children }: { icon?: IconType; tone: Tone; children: ReactNode }) {
  return (
    <span className={cx('state', `tone-${tone}`)}>
      {Icon ? <Icon aria-hidden="true" /> : null}
      <span className="truncate">{children}</span>
    </span>
  )
}

export function ShowMore({ hidden, open, onToggle }: { hidden: number; open: boolean; onToggle: () => void }) {
  if (hidden <= 0 && !open) return null
  return (
    <button type="button" data-nav="" className="show-more" onClick={onToggle}>
      {open ? 'Show less' : `Show ${hidden} more`}
    </button>
  )
}

export function Callout({ tone, children, action, onDismiss }: { tone: 'bad' | 'warn' | 'ok' | 'muted'; children: ReactNode; action?: ReactNode; onDismiss?: () => void }) {
  const Icon = tone === 'bad' ? LuCircleAlert : tone === 'warn' ? LuTriangleAlert : null
  return (
    <div className={cx('callout', `callout-${tone}`)} role={tone === 'bad' ? 'alert' : 'status'}>
      {Icon ? <Icon aria-hidden="true" className="callout-icon" /> : null}
      <div className="callout-body">
        {children}
        {action ? <div className="callout-action">{action}</div> : null}
      </div>
      {onDismiss ? <IconButton icon={LuX} label="Dismiss" className="small" onClick={onDismiss} /> : null}
    </div>
  )
}

export function Empty({ icon: Icon, title, children, action }: { icon: IconType; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="empty">
      <Icon aria-hidden="true" />
      <p className="empty-title">{title}</p>
      {children ? <p>{children}</p> : null}
      {action}
    </div>
  )
}

/** Stand-ins in the shape of the rows about to appear. CSS shows them only after a moment. */
export function LoadingRows({ label, rows = 6 }: { label: string; rows?: number }) {
  return (
    <div className="loading" role="status" aria-label={label}>
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="loading-row">
          <span className="loading-icon" />
          <span className="loading-lines">
            <span style={{ width: `${[78, 62, 86, 70][i % 4]}%` }} />
            <span style={{ width: `${[40, 52, 34, 46][i % 4]}%` }} />
          </span>
        </div>
      ))}
    </div>
  )
}
