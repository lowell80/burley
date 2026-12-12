// @vitest-environment happy-dom
import { describe, expect, test } from 'vitest'
import {
  CALLOUT_TYPES,
  buildCalloutDecorations,
  findCalloutBlocks,
  parseCalloutHeader,
} from './callouts'
import { callout, renderMarkdown } from './markdown'
import type { Text } from '@codemirror/state'
import { EditorState } from '@codemirror/state'
import { markdown } from '@codemirror/lang-markdown'

function docText(markdown: string): Text {
  return EditorState.create({ doc: markdown }).doc
}

function renderCallout(type: string, title: string, body: string, folded = false): string {
  const spec = parseCalloutHeader(`[!${type}] ${title}`)
  spec!.collapsed = folded
  return callout.renderer({ spec, body })
}

describe('parseCalloutHeader', () => {
  test('plain header', () => {
    const spec = parseCalloutHeader('[!note]')
    expect(spec).not.toBeNull()
    expect(spec!.type).toBe('note')
    expect(spec!.label).toBe('Note')
    expect(spec!.collapsed).toBe(false)
  })

  test('custom title overrides the default label', () => {
    expect(parseCalloutHeader('[!tip] My tip')!.label).toBe('My tip')
  })

  test('minus means collapsed', () => {
    expect(parseCalloutHeader('[!warning]-')!.collapsed).toBe(true)
  })

  test('plus means expanded', () => {
    expect(parseCalloutHeader('[!warning]+')!.collapsed).toBe(false)
  })

  test('type is case-insensitive', () => {
    expect(parseCalloutHeader('[!NOTE]')!.type).toBe('note')
  })

  test('aliases resolve to their canonical type', () => {
    expect(parseCalloutHeader('[!summary]')!.type).toBe('abstract')
    expect(parseCalloutHeader('[!tldr]')!.type).toBe('abstract')
    expect(parseCalloutHeader('[!error]')!.type).toBe('danger')
    expect(parseCalloutHeader('[!faq]')!.type).toBe('question')
  })

  test('unknown types keep their name and render neutral', () => {
    const spec = parseCalloutHeader('[!roadmap] Q3 plan')
    expect(spec!.type).toBe('roadmap')
    expect(spec!.label).toBe('Q3 plan')
    expect(spec!.known).toBe(false)
  })

  test('dashed and underscored type names are allowed', () => {
    const spec = parseCalloutHeader('[!meeting-summary] Meeting Summary, Meeting Notes')
    expect(spec!.type).toBe('meeting-summary')
    expect(spec!.label).toBe('Meeting Summary, Meeting Notes')
    expect(spec!.known).toBe(false)
    expect(parseCalloutHeader('[!my_type]')!.type).toBe('my_type')
  })

  test('pipe modifier noicon suppresses the icon', () => {
    expect(parseCalloutHeader('[!OTHER|noicon] Skip')!.noIcon).toBe(true)
    expect(parseCalloutHeader('[!note|noicon]')!.noIcon).toBe(true)
  })

  test('pipe modifier combines with the fold markers', () => {
    const spec = parseCalloutHeader('[!warning|noicon]-')
    expect(spec!.noIcon).toBe(true)
    expect(spec!.collapsed).toBe(true)
  })

  test('unknown pipe modifiers are ignored, plain headers have noicon false', () => {
    expect(parseCalloutHeader('[!tip|frobnicate]')!.noIcon).toBe(false)
    expect(parseCalloutHeader('[!tip]')!.noIcon).toBe(false)
  })

  test('non-callout lines return null', () => {
    expect(parseCalloutHeader('plain text')).toBeNull()
    expect(parseCalloutHeader('[!no space]')).toBeNull()
    expect(parseCalloutHeader('[!note extra]')).toBeNull()
  })

  test('all 13 built-in types are defined', () => {
    const expected = [
      'note',
      'abstract',
      'info',
      'tip',
      'question',
      'todo',
      'success',
      'warning',
      'failure',
      'danger',
      'bug',
      'quote',
      'example',
    ]
    for (const type of expected) {
      expect(CALLOUT_TYPES[type], type).toBeDefined()
    }
  })
})

describe('findCalloutBlocks', () => {
  test('finds a block with a body', () => {
    const blocks = findCalloutBlocks(docText('> [!note]\n> body line\n\nnext paragraph'))
    expect(blocks).toHaveLength(1)
    expect(blocks[0].spec.type).toBe('note')
    expect(blocks[0].bodyText).toBe('body line')
  })

  test('blockquote continues across consecutive > lines only', () => {
    const blocks = findCalloutBlocks(docText('> [!tip] t\n> a\n> b\nplain\n> [!info] i\n> c'))
    expect(blocks).toHaveLength(2)
    expect(blocks[0].bodyText).toBe('a\nb')
    expect(blocks[1].spec.type).toBe('info')
  })

  test('bare > lines keep the block going', () => {
    const blocks = findCalloutBlocks(docText('> [!note]\n>\n> after'))
    expect(blocks).toHaveLength(1)
    expect(blocks[0].bodyText).toBe('\nafter')
  })

  test('nested quote marks survive one-level stripping', () => {
    const blocks = findCalloutBlocks(docText('> [!note] outer\n> > [!tip] inner\n> > body'))
    expect(blocks).toHaveLength(1)
    expect(blocks[0].bodyText).toBe('> [!tip] inner\n> body')
  })

  test('a plain blockquote is not a callout', () => {
    expect(findCalloutBlocks(docText('> just a quote\n> more'))).toHaveLength(0)
  })

  test('callout header must be the first line of the quote', () => {
    const blocks = findCalloutBlocks(docText('> first line\n> [!note] later'))
    expect(blocks).toHaveLength(0)
  })
})

describe('callout rendering (marked extension)', () => {
  test('renders an open details element with icon and title', () => {
    const html = renderCallout('note', 'My note', 'body text')
    expect(html).toMatch(/^<details class="burley-callout burley-callout-note" open>/)
    expect(html).toContain('burley-callout-icon')
    expect(html).toContain('My note')
    expect(html).toContain('body text')
    expect(html).toMatch(/<\/details>$/)
  })

  test('minus renders collapsed (no open attribute)', () => {
    const html = renderCallout('tip', 'Hidden tip', 'inside', true)
    expect(html).not.toMatch(/<details[^>]*open/)
    expect(html).toContain('burley-callout-tip')
  })

  test('default callouts are open', () => {
    expect(renderCallout('info', 'i', 'x')).toMatch(/<details[^>]*open/)
  })

  test('callout body markdown is rendered recursively', () => {
    const html = renderCallout('note', '', '> [!tip] inner\n> inner body')
    expect(html).toContain('burley-callout-tip')
    expect(html).toContain('inner body')
  })

  test('unknown types render with their name', () => {
    const html = renderCallout('roadmap', 'Q3', 'plans')
    expect(html).toContain('burley-callout-roadmap')
    expect(html).toContain('Q3')
  })

  test('titles render inline markdown (links, emphasis)', () => {
    const html = callout.renderer({
      spec: {
        type: 'note',
        rawType: 'note',
        label: '[Sapphire r9700 not 32GB?](https://example.com/x)',
        icon: '📝',
        collapsed: false,
        noIcon: false,
        known: true,
      },
      body: '',
    })
    expect(html).toContain('<a href="https://example.com/x"')
    expect(html).toContain('Sapphire r9700 not 32GB?')
  })
})

describe('callout rendering (full pipeline)', () => {
  // happy-dom (the test DOM) strips <details> during sanitization; real
  // browsers keep it. These assertions cover what both environments share.
  test('callout markers and body survive the pipeline', () => {
    const html = renderMarkdown('> [!note] My note\n> body text')
    expect(html).toContain('burley-callout-head')
    expect(html).toContain('My note')
    expect(html).toContain('<p>body text</p>')
  })

  test('nested callouts render recursively through the pipeline', () => {
    const html = renderMarkdown('> [!note] outer\n> > [!tip] inner\n> > inner body')
    expect(html).toContain('burley-callout-tip')
    expect(html).toContain('inner body')
  })

  test('callout after a paragraph starts a new block', () => {
    const html = renderMarkdown('intro text\n> [!note] after\n> body')
    expect(html).toContain('intro text')
    expect(html).toContain('burley-callout-head')
    expect(html).toContain('body')
  })

  test('code spans containing the header are untouched', () => {
    const html = renderMarkdown('`> [!note]` is not a callout')
    expect(html).not.toContain('burley-callout-head')
  })

  test('dashed custom types render with their own class', () => {
    const spec = parseCalloutHeader('[!meeting-summary] Meeting Notes')
    const html = callout.renderer({ spec, body: 'body' })
    expect(html).toContain('burley-callout-meeting-summary')
    expect(html).toContain('Meeting Notes')
  })

  test('noicon modifier removes the icon from the rendered header', () => {
    const spec = parseCalloutHeader('[!note|noicon] bare')
    const html = callout.renderer({ spec, body: 'body' })
    expect(html).toContain('burley-callout-title')
    expect(html).not.toContain('burley-callout-icon')
    const withIcon = callout.renderer({ spec: { ...spec, noIcon: false }, body: 'body' })
    expect(withIcon).toContain('burley-callout-icon')
  })
})

describe('callout renderer (open/closed state)', () => {
  // Assert the <details> tag directly — happy-dom strips it from sanitized
  // output, so the renderer is the deterministic surface for this.
  function detailsTag(html: string): string {
    const m = /<details[^>]*>/.exec(html)
    return m ? m[0] : ''
  }

  test('plain callouts are open by default', () => {
    expect(detailsTag(renderCallout('tip', 'A tip', 'body'))).toBe(
      '<details class="burley-callout burley-callout-tip" open>',
    )
  })

  test('minus-fold callouts are closed by default', () => {
    expect(detailsTag(renderCallout('tip', 'A tip', 'body', true))).toBe(
      '<details class="burley-callout burley-callout-tip">',
    )
  })

  test('plus-fold callouts are open', () => {
    const spec = parseCalloutHeader('[!warning]+ explicit')
    expect(detailsTag(callout.renderer({ spec, body: 'x' }))).toContain(' open>')
  })
})

describe('callout editor decorations', () => {
  function decorationsFor(doc: string): any[] {
    const state = EditorState.create({
      doc,
      extensions: [markdown()],
      // Park the cursor after the block so the widget path (not the
      // cursor-inside raw-source path) is taken.
      selection: { anchor: doc.length },
    })
    const set = buildCalloutDecorations(state)
    const out: any[] = []
    set.between(0, Number.MAX_SAFE_INTEGER, (from, to, value: any) => {
      out.push({ from, to, widget: value.widget })
    })
    return out
  }

  test('callout with inline code in the body still gets a widget', () => {
    const ranges = decorationsFor('> [!note] driver notes\n> the `amdgpu` driver reserves memory\n')
    expect(ranges.length).toBe(1)
    expect(ranges[0].from).toBe(0)
    expect((ranges[0] as any).widget).toBeTruthy()
  })

  test('a callout quoted inside a fenced code block is left alone', () => {
    const ranges = decorationsFor('````\n> [!note] not a callout\n> body\n````\n')
    const widgets = ranges.filter((r) => (r as any).widget)
    expect(widgets.length).toBe(0)
  })
})
