// A stand-in for `window.orca`, for the preview page and the panel tests. Never part of the bundle.

type Handler = (input: any) => unknown

export type FrameMock = {
  orca: Record<string, unknown>
  /** What the panel asked its worker, in order. */
  calls: { name: string; input: unknown }[]
  /** Links the panel asked Orca to open. */
  opened: string[]
  storage: Record<string, unknown>
  /** Sends a worker or Orca event to the panel. */
  post(event: string, payload: unknown): void
}

export function createFrameMock({ requests, storage = {} }: { requests: Record<string, Handler>; storage?: Record<string, unknown> }): FrameMock {
  const handlers = new Map<string, Set<Handler>>()
  const on = (event: string, handler: Handler) => {
    const set = handlers.get(event) ?? new Set()
    handlers.set(event, set.add(handler))
    return { dispose: () => set.delete(handler) }
  }
  const copy = <T>(value: T): T => (value === undefined ? value : structuredClone(value))
  const mock: FrameMock = {
    calls: [],
    opened: [],
    storage,
    post: (event, payload) => {
      for (const handler of handlers.get(event) ?? []) handler(copy(payload))
    },
    orca: {
      locale: 'en',
      on,
      plugin: {
        on,
        async request(name: string, input: unknown) {
          mock.calls.push({ name, input: copy(input) })
          const handler = requests[name]
          if (!handler) throw new Error(`No handler for ${name}`)
          return copy(await handler(input))
        }
      },
      storage: {
        get: async (key: string) => copy(storage[key] ?? null),
        set: async (key: string, value: unknown) => {
          storage[key] = copy(value)
        }
      },
      shell: {
        openExternal: async (url: string) => {
          mock.opened.push(url)
          return { opened: true }
        }
      }
    }
  }
  return mock
}
