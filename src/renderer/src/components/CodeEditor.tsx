import CodeMirror from '@uiw/react-codemirror'
import { markdown } from '@codemirror/lang-markdown'
import { python } from '@codemirror/lang-python'
import { json } from '@codemirror/lang-json'
import { yaml, yamlFrontmatter } from '@codemirror/lang-yaml'
import { EditorView } from '@codemirror/view'
import { useMemo } from 'react'

function languageFor(path: string): ReturnType<typeof markdown>[] {
  const p = path.toLowerCase()
  // SKILL.md starts with YAML frontmatter; highlight it as YAML instead of a setext heading
  if (p.endsWith('.md') || p.endsWith('.markdown'))
    return [yamlFrontmatter({ content: markdown() })]
  if (p.endsWith('.yaml') || p.endsWith('.yml')) return [yaml()]
  if (p.endsWith('.py')) return [python()]
  if (p.endsWith('.json')) return [json()]
  return []
}

export function CodeEditor({
  path,
  value,
  onChange,
  readOnly
}: {
  path: string
  value: string
  onChange: (v: string) => void
  readOnly?: boolean
}): React.JSX.Element {
  const extensions = useMemo(() => [...languageFor(path), EditorView.lineWrapping], [path])
  return (
    <CodeMirror
      value={value}
      onChange={onChange}
      theme="light"
      height="100%"
      className="h-full"
      readOnly={readOnly}
      extensions={extensions}
      basicSetup={{ foldGutter: true, highlightActiveLine: true }}
    />
  )
}
