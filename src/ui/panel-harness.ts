// Runs the built panel, the very files Orca loads, in a DOM for the tests.
import { readFileSync } from 'node:fs'
import { JSDOM } from 'jsdom'
import { createFrameMock } from './frame-mock.ts'

type Options = Parameters<typeof createFrameMock>[0]

export async function mountPanel(options: Options) {
  const mock = createFrameMock(options)
  const problems: string[] = []
  const dom = new JSDOM(readFileSync('panel/index.html', 'utf8').replace(/<script.*<\/script>|<link .*>/g, ''), { runScripts: 'outside-only', pretendToBeVisual: true, url: 'https://panel.test/' })
  const { window } = dom
  const { document } = window
  window.addEventListener('error', (event) => problems.push(event.message))
  window.console.error = (...parts: unknown[]) => void problems.push(parts.map(String).join(' '))
  Object.assign(window, { orca: mock.orca, structuredClone, CSS: { escape: (text: string) => text.replace(/["\\]/g, '\\$&') } })
  window.eval(readFileSync('panel/panel.js', 'utf8'))

  const settle = async () => {
    for (let i = 0; i < 4; i++) await new Promise((resolve) => window.setTimeout(resolve, 5))
  }
  const text = (element: Element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim()
  const nameOf = (element: Element) => element.getAttribute('aria-label') ?? text(element)
  const wanted = (value: string, name: string | RegExp) => (typeof name === 'string' ? value === name : name.test(value))
  const all = (selector: string) => [...document.querySelectorAll<HTMLElement>(selector)].filter((element) => !element.closest('[hidden]'))
  const find = (selector: string, name: string | RegExp) => all(selector).find((element) => wanted(nameOf(element), name)) ?? null
  const need = (selector: string, name: string | RegExp) => {
    const element = find(selector, name)
    if (!element) throw new Error(`No ${selector} named ${name}. There are: ${all(selector).map(nameOf).join(' | ')}`)
    return element
  }

  const view = {
    ...mock,
    window,
    document,
    problems,
    settle,
    all,
    find,
    text: () => text(document.body),
    /** Presses the button, tab or menu item with this name. */
    async press(name: string | RegExp, selector = 'button') {
      need(selector, name).click()
      await settle()
    },
    async type(label: string, value: string) {
      const field = need('input, textarea', label) as HTMLInputElement
      const proto = field.tagName === 'TEXTAREA' ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype
      Object.getOwnPropertyDescriptor(proto, 'value')!.set!.call(field, value)
      field.dispatchEvent(new window.Event('input', { bubbles: true }))
      await settle()
    },
    valueOf: (label: string) => (need('input, textarea', label) as HTMLInputElement).value,
    async key(key: string, init: Record<string, unknown> = {}) {
      ;(document.activeElement ?? document.body).dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init }))
      await settle()
    },
    /** Opens a menu, then presses the items named, one page after another. */
    async menu(button: string, ...items: (string | RegExp)[]) {
      await view.press(button)
      for (const item of items) await view.press(item, '[role^=menuitem]')
    },
    menuItems: () => all('[role^=menuitem]').map(text),
    async send(event: string, payload: unknown) {
      mock.post(event, payload)
      await settle()
    },
    /** The ids of the rows drawn, in order. */
    rows: () => all('[data-row]').map((row) => row.dataset.row!),
    /** Section names with how many rows each says it has. */
    sections: () => all('.section-toggle').map(text),
    /** What was saved, once the panel's save delay has passed. */
    async saved(key: string) {
      await new Promise((resolve) => window.setTimeout(resolve, 200))
      return mock.storage[key] as Record<string, unknown> | undefined
    },
    close: () => window.close()
  }
  await settle()
  return view
}

export type PanelView = Awaited<ReturnType<typeof mountPanel>>
