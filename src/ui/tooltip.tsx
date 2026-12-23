// One tooltip for the page: any element with `data-tip` gets it after a short hover or on keyboard focus.
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

const DELAY_MS = 500
const GAP = 6
const EDGE = 6

export function TooltipLayer() {
  const [tip, setTip] = useState<{ text: string; from: DOMRect } | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | null = null
    let over: Element | null = null
    const hide = () => {
      if (timer) clearTimeout(timer)
      timer = null
      over = null
      setTip(null)
    }
    const show = (target: Element | null) => {
      if (target === over) return
      hide()
      over = target
      if (!target) return
      timer = setTimeout(() => {
        const text = target.getAttribute('data-tip')
        const menuOpen = target.hasAttribute('aria-haspopup') && target.getAttribute('aria-expanded') === 'true'
        if (text && target.isConnected && !menuOpen) setTip({ text, from: target.getBoundingClientRect() })
      }, DELAY_MS)
    }
    const closest = (event: Event) => (event.target instanceof Element ? event.target.closest('[data-tip]') : null)
    const onOver = (event: Event) => show(closest(event))
    const onFocus = (event: Event) => {
      if (event.target instanceof Element && event.target.matches(':focus-visible')) show(closest(event))
    }
    document.addEventListener('pointerover', onOver)
    document.addEventListener('focusin', onFocus)
    for (const type of ['pointerdown', 'keydown', 'focusout', 'pointerleave']) document.addEventListener(type, hide)
    document.addEventListener('scroll', hide, true)
    return () => {
      hide()
      document.removeEventListener('pointerover', onOver)
      document.removeEventListener('focusin', onFocus)
      for (const type of ['pointerdown', 'keydown', 'focusout', 'pointerleave']) document.removeEventListener(type, hide)
      document.removeEventListener('scroll', hide, true)
    }
  }, [])

  useLayoutEffect(() => {
    const box = ref.current
    if (!box || !tip) return
    const { from } = tip
    const left = from.left + from.width / 2 - box.offsetWidth / 2
    const below = from.bottom + GAP
    const fits = below + box.offsetHeight + EDGE <= window.innerHeight
    box.style.left = `${Math.max(EDGE, Math.min(left, window.innerWidth - box.offsetWidth - EDGE))}px`
    box.style.top = `${fits ? below : Math.max(EDGE, from.top - GAP - box.offsetHeight)}px`
  }, [tip])

  // Every control already names itself, so the tooltip is for the eye only.
  return tip ? (
    <div ref={ref} className="tooltip" aria-hidden="true">
      <span>{tip.text}</span>
    </div>
  ) : null
}
