import { useLayoutEffect, type RefObject } from 'react'
import type { Store } from './store'

/** Puts a view back where it was scrolled to once its content is there (`ready`), and remembers where it stops. */
export function useSavedScroll<S extends { scroll: Record<string, number> }>(store: Store<S>, ref: RefObject<HTMLElement | null>, view: string, ready: boolean): void {
  useLayoutEffect(() => {
    const element = ref.current
    if (!element || !ready) return
    element.scrollTop = store.get().scroll[view] ?? 0
    const save = () => store.set(({ scroll }) => ({ scroll: { ...scroll, [view]: Math.round(element.scrollTop) } }) as Partial<S>)
    element.addEventListener('scrollend', save)
    return () => element.removeEventListener('scrollend', save)
  }, [store, ref, view, ready])
}
