import { useContext } from "react";
import ReactMarkdown, { type Components, defaultUrlTransform } from "react-markdown";
import remarkGfm from "remark-gfm";
import { cx } from "../lib/cls";
import { t } from "../lib/i18n";
import { isWebLink, LinkScopeContext, looksLikePath, openLink, useLinkPath } from "../lib/links";

/**
 * Markdown, with its links opening outside the app: web pages in the browser, files and folders
 * (file:// URLs, paths, and code spans that name a file) with their default app or, with Shift, in
 * their folder. Inside an analysis (LinkScopeContext), relative paths are looked for in its
 * workspace, skill snapshot and dump.
 */
export function Markdown({
  text,
  className
}: {
  text: string
  className?: string
}): React.JSX.Element {
  return (
    <div
      className={cx(
        'prose prose-sm selectable max-w-none prose-headings:text-gray-900 prose-strong:text-gray-900 prose-a:text-brand-600 prose-code:text-brand-700 prose-code:before:content-none prose-code:after:content-none',
        className
      )}
    >
      <ReactMarkdown
        remarkPlugins={[remarkGfm, remarkPathLinks]}
        urlTransform={keepFileLinks}
        components={COMPONENTS}
      >
        {text}
      </ReactMarkdown>
    </div>
  )
}

/**
 * react-markdown drops links that aren't http(s), mailto and a few more: file:// URLs and C:\ paths
 * are kept, as clicking them never navigates (see LinkOut). Scripts are still dropped.
 */
function keepFileLinks(url: string, key: string): string {
  if (key === 'href' && !/^\s*(?:javascript|vbscript|data):/i.test(url)) return url
  return defaultUrlTransform(url)
}

const fileHint = (): string => t('Click to open · Shift+click to show in its folder')

function LinkOut({
  href,
  children
}: {
  href?: string
  children?: React.ReactNode
}): React.JSX.Element {
  const scope = useContext(LinkScopeContext)
  const web = !!href && isWebLink(href)
  return (
    <a
      href={href}
      title={href && !href.startsWith('#') ? (web ? href : `${href}\n${fileHint()}`) : undefined}
      onClick={(e) => {
        e.preventDefault()
        if (href && !href.startsWith('#')) void openLink(scope, href, e.shiftKey)
      }}
    >
      {children}
    </a>
  )
}

/** Inline code; one that names a URL, or a file or folder that is there, is a link to it. */
function Code({
  className,
  children
}: {
  className?: string
  children?: React.ReactNode
}): React.JSX.Element {
  const scope = useContext(LinkScopeContext)
  const text = typeof children === 'string' && !className ? children.trim() : ''
  const web = isWebLink(text) && !/\s/.test(text)
  const path = useLinkPath(scope, text, !web && looksLikePath(text))
  if (!web && !path) return <code className={className}>{children}</code>
  return (
    <a
      href={web ? text : undefined}
      className="cursor-pointer decoration-dotted underline-offset-2"
      title={web ? text : `${path}\n${fileHint()}`}
      onClick={(e) => {
        e.preventDefault()
        void openLink(scope, web ? text : path!, e.shiftKey)
      }}
    >
      <code>{children}</code>
    </a>
  )
}

const COMPONENTS: Components = {
  a: ({ href, children }) => <LinkOut href={href}>{children}</LinkOut>,
  code: ({ className, children }) => <Code className={className}>{children}</Code>
}

// ---- bare absolute paths in text (C:\…\report.md, file:///…) become links

interface MdNode {
  type: string
  value?: string
  url?: string
  children?: MdNode[]
}

/** Not looked into: links already, code, raw HTML. */
const NO_LINKS_IN = new Set(['link', 'linkReference', 'definition', 'inlineCode', 'code', 'html'])

/** Up to a space, a quote or full-width punctuation (reports are often in Chinese). */
const BARE_PATH =
  /file:\/\/\/[^\s<>"'`]+|(?<![\w\\/])[A-Za-z]:[\\/][^\s<>"'`|?*，。；：、（）「」【】《》]*/g

function remarkPathLinks() {
  return (tree: MdNode): void => linkPaths(tree)
}

function linkPaths(node: MdNode): void {
  if (!node.children) return
  node.children = node.children.flatMap((child) => {
    if (child.type === 'text' && child.value) return splitPaths(child.value)
    if (!NO_LINKS_IN.has(child.type)) linkPaths(child)
    return [child]
  })
}

function splitPaths(text: string): MdNode[] {
  const out: MdNode[] = []
  let last = 0
  for (const m of text.matchAll(BARE_PATH)) {
    // a sentence's full stop or a closing bracket after the path
    const path = m[0].replace(/[.,;:!?)\]}]+$/, '')
    if (path.length < 4) continue
    if (m.index > last) out.push({ type: 'text', value: text.slice(last, m.index) })
    out.push({ type: 'link', url: path, children: [{ type: 'text', value: path }] })
    last = m.index + path.length
  }
  if (last === 0) return [{ type: 'text', value: text }]
  if (last < text.length) out.push({ type: 'text', value: text.slice(last) })
  return out
}
