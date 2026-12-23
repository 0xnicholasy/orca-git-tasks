// GitHub text as Orca draws it. Anyone who can open an issue writes this text, so it becomes React
// elements only: HTML in it is shown as its words, and a link opens nothing but a web page.
import { Component, createContext, useContext, type ReactNode } from 'react'
import Markdown, { type Components } from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { openLink, webUrl } from './state'

/** A line's quote and list marks past the tenth: thousands of them would nest too deep to draw. */
const DEEP = /^((?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t]))){10})(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))+/gm

/** A comment-free, cut body: templates leave HTML comments, and a body can be 64 KB. */
export function cleanBody(body: string, limit: number): string {
  let text = ''
  let at = 0
  for (;;) {
    const from = body.indexOf('<!--', at)
    if (from < 0) break
    const to = body.indexOf('-->', from + 4)
    // Never closed: as in Markdown, a comment only when it starts its line.
    if (to < 0 && body.slice(body.lastIndexOf('\n', from) + 1, from).trim() !== '') break
    text += body.slice(at, from)
    at = to < 0 ? body.length : to + 3
  }
  text = (text + body.slice(at)).replace(DEEP, '$1').trim()
  return text.length > limit ? `${text.slice(0, limit).trimEnd()}\n\n… continued on GitHub.` : text
}

type Node = { type: string; value?: string; url?: string; children?: Node[] }

const attribute = (tag: string, name: string) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)?.slice(1).find((value) => value !== undefined)

/** An HTML snippet's words, with each image as a link to it. */
function wordsOf(html: string): Node[] {
  const out: Node[] = []
  for (const part of html.split(/(<[^<>]*>)/)) {
    if (!part.startsWith('<')) {
      if (part.trim()) out.push({ type: 'text', value: part.replace(/\s+/g, ' ') })
    } else if (/^<img\s/i.test(part)) {
      const url = attribute(part, 'src')
      if (url) out.push({ type: 'link', url, children: [{ type: 'text', value: attribute(part, 'alt') || 'Image' }] })
    } else if (/^<br/i.test(part)) out.push({ type: 'break' })
  }
  return out
}

const BLOCK_PARENTS = new Set(['root', 'blockquote', 'listItem', 'footnoteDefinition'])

function htmlToWords() {
  const visit = (node: Node) => {
    if (!node.children) return
    node.children = node.children.flatMap((child) => {
      if (child.type !== 'html') {
        visit(child)
        return [child]
      }
      const words = wordsOf(child.value ?? '')
      return words.length > 0 && BLOCK_PARENTS.has(node.type) ? [{ type: 'paragraph', children: words }] : words
    })
  }
  return visit
}

const InLink = createContext(false)

/** An address in a link's text that is not where the link goes is followed by where it does go. */
function trueHost(url: string, text: ReactNode): string | null {
  const shown = /^\s*(?:https?:\/\/|www\.)?((?:[\w-]+\.)+[a-z]{2,})(?=[/:?#]|\s*$)/i.exec([text].flat().filter((part) => typeof part === 'string').join(''))
  const bare = (host: string) => host.toLowerCase().replace(/^www\./, '')
  const { hostname } = new URL(url)
  return shown && bare(shown[1]!) !== bare(hostname) ? hostname : null
}

function Link({ href, children }: { href?: string | undefined; children?: ReactNode }) {
  const inside = useContext(InLink)
  const url = webUrl(href ?? '')
  // A badge is an image in a link: one place to go, the one its tooltip names.
  if (!url || inside) return <span>{children}</span>
  const host = trueHost(url, children)
  return (
    <a
      href={url}
      data-tip={url}
      onClick={(event) => {
        event.preventDefault()
        openLink(url)
      }}
    >
      <InLink value={true}>{children}</InLink>
      {host ? ` (${host})` : null}
    </a>
  )
}

const Heading: Components['h1'] = ({ children }) => <h3>{children}</h3>

const components: Components = {
  a: ({ href, children }) => <Link href={href}>{children}</Link>,
  // The panel has no network, so an image is a link to it.
  img: ({ src, alt }) => <Link href={typeof src === 'string' ? src : ''}>{alt || 'Image'}</Link>,
  h1: Heading,
  h2: Heading,
  h3: Heading,
  h4: Heading,
  h5: Heading,
  h6: Heading,
  table: ({ children }) => (
    <div className="md-table">
      <table>{children}</table>
    </div>
  )
}

/**
 * Whether a paragraph holds more emphasis and link marks, or a line more table marks, than anyone
 * writes. The parser's time grows with their square, so such text would freeze the panel for seconds.
 */
const isTooDense = (text: string): boolean =>
  text.split(/\n\s*\n/).some((block) => (block.match(/[*_~[\]]/g)?.length ?? 0) > 1000) || text.split('\n').some((line) => line.split('|').length > 200)

/** Text that cannot be drawn as Markdown is shown as written, so one item never blanks the panel. */
class AsWritten extends Component<{ text: string; children: ReactNode }, { failed: boolean }> {
  override state = { failed: false }
  static getDerivedStateFromError = () => ({ failed: true })
  override render() {
    return this.state.failed ? <p className="as-written">{this.props.text}</p> : this.props.children
  }
}

export function Body({ text }: { text: string }) {
  if (isTooDense(text)) {
    return (
      <div className="md">
        <p className="as-written">{text}</p>
      </div>
    )
  }
  return (
    <div className="md">
      <AsWritten key={text} text={text}>
        <Markdown remarkPlugins={[remarkGfm, htmlToWords]} components={components}>
          {text}
        </Markdown>
      </AsWritten>
    </div>
  )
}
