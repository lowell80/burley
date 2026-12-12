/**
 * Obsidian-style callouts for the live preview.
 *
 *   > [!note] Title
 *   > body text
 *   > [!tip]- starts collapsed
 *   > [!warning]+ starts expanded
 *
 * Callout blocks are replaced with a `<details>` widget while the cursor is
 * elsewhere (same pattern as the math/details previews); moving the cursor
 * into the block reveals the raw source.
 */
import { StateField, type EditorState, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, WidgetType, type DecorationSet } from '@codemirror/view'
import type { Text } from '@codemirror/state'
import { syntaxTree } from '@codemirror/language'
import { isMouseSelecting, mouseSelectingEnded, previewGeometryChanged, readOnlyFacet, selectionTouches } from './cm'
import { getActiveView } from './viewRef'

// The body renderer is injected by markdown.ts (avoids an import cycle,
// which breaks the CJS default import of dompurify under vitest).
let renderBody: (md: string) => string = (md) => md
export function setCalloutBodyRenderer(fn: (md: string) => string): void {
  renderBody = fn
}

export interface CalloutTypeSpec {
  label: string
  icon: string
}

/** Obsidian's 13 built-in callout types. */
export const CALLOUT_TYPES: Record<string, CalloutTypeSpec> = {
  note: { label: 'Note', icon: '📝' },
  abstract: { label: 'Abstract', icon: '📋' },
  info: { label: 'Info', icon: 'ℹ️' },
  tip: { label: 'Tip', icon: '💡' },
  question: { label: 'Question', icon: '❓' },
  todo: { label: 'To-do', icon: '☑️' },
  success: { label: 'Success', icon: '✅' },
  warning: { label: 'Warning', icon: '⚠️' },
  failure: { label: 'Failure', icon: '❌' },
  danger: { label: 'Danger', icon: '🚨' },
  bug: { label: 'Bug', icon: '🐛' },
  quote: { label: 'Quote', icon: '💬' },
  example: { label: 'Example', icon: '📌' },
}

/** Obsidian type aliases (e.g. `[!summary]` → abstract). */
const CALLOUT_ALIASES: Record<string, string> = {
  summary: 'abstract',
  tldr: 'abstract',
  hint: 'tip',
  important: 'tip',
  check: 'success',
  done: 'success',
  help: 'question',
  faq: 'question',
  caution: 'warning',
  attention: 'warning',
  fail: 'failure',
  missing: 'failure',
  error: 'danger',
  cite: 'quote',
}

export interface CalloutSpec {
  /** Canonical type (e.g. `abstract` for `[!summary]`). */
  type: string
  /** Type exactly as written. */
  rawType: string
  label: string
  icon: string
  collapsed: boolean
  /** True for `[!type|noicon]` — the header renders without an icon. */
  noIcon: boolean
  /** False for user-defined types (styled with the neutral scheme). */
  known: boolean
}

// Types may contain dashes/underscores (`[!meeting-summary]`); an optional
// `|mods` list inside the brackets sets header options (`[!note|noicon]`).
const HEADER_RE = /^\[!([a-zA-Z][a-zA-Z0-9_-]*)(\|([^\]]*))?\][ \t]*([+-])?[ \t]*(.*)$/

/** Header modifiers understood from `[!type|mods]`. */
function parseHeaderModifiers(raw: string | undefined): { noIcon: boolean } {
  const mods = new Set(
    (raw ?? '')
      .split(/[,\s]+/)
      .map((m) => m.trim().toLowerCase())
      .filter(Boolean)
  )
  return { noIcon: mods.has('noicon') }
}

/**
 * Parse the text of a blockquote line that may open a callout, i.e. the line
 * after the leading `>`. Returns null when the line is not a callout header.
 */
export function parseCalloutHeader(line: string): CalloutSpec | null {
  const match = HEADER_RE.exec(line.trim())
  if (!match) return null
  const rawType = match[1].toLowerCase()
  const { noIcon } = parseHeaderModifiers(match[3])
  const fold = match[4]
  const title = match[5].trim()
  const canonical = CALLOUT_TYPES[rawType] ? rawType : CALLOUT_ALIASES[rawType]
  if (canonical) {
    const spec = CALLOUT_TYPES[canonical]
    return {
      type: canonical,
      rawType,
      label: title || spec.label,
      icon: spec.icon,
      collapsed: fold === '-',
      noIcon,
      known: true,
    }
  }
  // Unknown (user-defined) types render with the neutral scheme, like Obsidian.
  return {
    type: rawType,
    rawType,
    label: title || rawType,
    icon: '📎',
    collapsed: fold === '-',
    noIcon,
    known: false,
  }
}

/** A callout block in the document (header line + consecutive `>` lines). */
export interface CalloutBlock {
  from: number
  to: number
  spec: CalloutSpec
  /** Position where the body text starts (end of the header line if empty). */
  bodyFrom: number
  /** Inner markdown with one level of blockquote markers removed. */
  bodyText: string
}

const QUOTE_PREFIX = /^ {0,3}[ \t]?>[ \t]?/

/**
 * Find all callout blocks in the document. A block is a `> [!type]` header
 * line plus the consecutive blockquote lines that follow it.
 */
export function findCalloutBlocks(doc: Text): CalloutBlock[] {
  const blocks: CalloutBlock[] = []
  let n = 1
  while (n <= doc.lines) {
    const line = doc.line(n)
    const quote = QUOTE_PREFIX.exec(line.text)
    if (!quote) {
      n++
      continue
    }
    const spec = parseCalloutHeader(line.text.slice(quote[0].length))
    // A callout must open its blockquote (like the rendered markdown).
    const prevIsQuote = n > 1 && /^ {0,3}[ \t]?>/.test(doc.line(n - 1).text)
    if (!spec || prevIsQuote) {
      n++
      continue
    }
    let end = n
    let k = n + 1
    while (k <= doc.lines && /^ {0,3}[ \t]?>/.test(doc.line(k).text)) {
      end = k
      k++
    }
    const bodyLines: string[] = []
    for (let i = n + 1; i <= end; i++) {
      bodyLines.push(doc.line(i).text.replace(QUOTE_PREFIX, ''))
    }
    blocks.push({
      from: line.from,
      to: doc.line(end).to,
      spec,
      bodyFrom: end > n ? doc.line(n + 1).from : line.to,
      bodyText: bodyLines.join('\n'),
    })
    n = end + 1
  }
  return blocks
}

/** Ranges covered by callout blocks (for other preview fields to skip). */
export function calloutRanges(doc: Text): Array<[number, number]> {
  return findCalloutBlocks(doc).map((b) => [b.from, b.to])
}

class CalloutWidget extends WidgetType {
  constructor(
    readonly block: CalloutBlock,
    readonly editPos: number,
    readonly readOnly: boolean,
  ) {
    super()
  }

  eq(other: CalloutWidget): boolean {
    return (
      other.block.from === this.block.from &&
      other.block.to === this.block.to &&
      other.block.spec.label === this.block.spec.label &&
      other.block.spec.icon === this.block.spec.icon &&
      other.block.spec.collapsed === this.block.spec.collapsed &&
      other.block.spec.noIcon === this.block.spec.noIcon &&
      other.block.bodyText === this.block.bodyText
    )
  }

  toDOM(): HTMLElement {
    const { spec } = this.block
    const wrap = document.createElement('details')
    wrap.className = `cm-burley-callout-wrap burley-callout burley-callout-${spec.type}`
    if (!spec.collapsed) wrap.open = true

    const head = document.createElement('summary')
    head.className = 'burley-callout-head'
    const children: HTMLElement[] = []
    if (!spec.noIcon) {
      const icon = document.createElement('span')
      icon.className = 'burley-callout-icon'
      icon.textContent = spec.icon
      children.push(icon)
    }
    const title = document.createElement('span')
    title.className = 'burley-callout-title'
    title.textContent = spec.label
    children.push(title)
    head.append(...children)

    const content = document.createElement('div')
    content.className = 'burley-callout-content'
    content.innerHTML = renderBody(this.block.bodyText)

    wrap.append(head, content)

    // Clicks on the content jump the cursor to the body (like the other
    // preview widgets); clicks on the head let the native toggle work.
    wrap.addEventListener('click', (event) => {
      event.stopPropagation()
      if (event.target === head || head.contains(event.target as Node)) return
      const view = getActiveView()
      if (!view) return
      const pos = Math.min(this.editPos, view.state.doc.length)
      view.dispatch({ selection: { anchor: pos }, scrollIntoView: true })
      view.focus()
    })
    return wrap
  }

  ignoreEvent(): boolean {
    return this.readOnly
  }
}

function codeRanges(state: EditorState): Array<[number, number]> {
  const ranges: Array<[number, number]> = []
  syntaxTree(state).iterate({
    enter: (node) => {
      if (node.name === 'FencedCode' || node.name === 'InlineCode' || node.name === 'CodeBlock') {
        ranges.push([node.from, node.to])
      }
    },
  })
  return ranges
}

export function buildCalloutDecorations(state: EditorState): DecorationSet {
  const decorations: Range<Decoration>[] = []
  const readOnly = state.facet(readOnlyFacet)
  const code = codeRanges(state)
  // Only skip callouts whose header line sits *inside* a code region (e.g.
  // `> [!x]` quoted inside a fenced block). Inline code inside the callout
  // body must not disqualify the block — that hid real callouts in the editor.
  const blocks = findCalloutBlocks(state.doc).filter((b) => !code.some(([f, t]) => b.from >= f && b.from < t))

  for (const block of blocks) {
    if (!readOnly && selectionTouches(state, block.from, block.to)) {
      // Cursor inside: show the raw source lines (styled, not replaced).
      for (let pos = block.from; pos <= block.to; ) {
        const line = state.doc.lineAt(pos)
        decorations.push(Decoration.line({ class: 'cm-burley-callout-source-line' }).range(line.from))
        pos = line.to + 1
      }
      continue
    }
    decorations.push(
      Decoration.replace({
        widget: new CalloutWidget(block, block.bodyFrom, readOnly),
        block: true,
      }).range(block.from, block.to),
    )
  }
  return Decoration.set(decorations, true)
}

/** Live-preview `<details>` widgets for `> [!type]` callout blocks. */
export const calloutField: StateField<DecorationSet> = StateField.define<DecorationSet>({
  create: buildCalloutDecorations,
  update(deco, tr) {
    if (tr.docChanged || tr.reconfigured || previewGeometryChanged(tr) || mouseSelectingEnded(tr)) {
      return buildCalloutDecorations(tr.state)
    }
    if (isMouseSelecting(tr.state)) return deco
    if (tr.selection || tr.startState.facet(readOnlyFacet) !== tr.state.facet(readOnlyFacet)) {
      return buildCalloutDecorations(tr.state)
    }
    return deco
  },
  provide: (field) => EditorView.decorations.from(field),
})
