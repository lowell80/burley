import { describe, expect, test } from 'vitest'
import type { FlatFile } from './api'
import {
  buildNoteIndex,
  parseWikiLink,
  parseWikiLinkInner,
  resolveWikiTarget,
  wikiDisplayName,
  wikiHref,
} from './wikiLinks'

function file(path: string): FlatFile {
  return { path, name: path.split('/').pop() ?? path, modTime: 0, size: 0 }
}

describe('parseWikiLinkInner', () => {
  test('plain target', () => {
    expect(parseWikiLinkInner('Example')).toEqual({ target: 'Example' })
  })

  test('target with spaces', () => {
    expect(parseWikiLinkInner('My Note')).toEqual({ target: 'My Note' })
  })

  test('alias', () => {
    expect(parseWikiLinkInner('Example|Custom name')).toEqual({
      target: 'Example',
      alias: 'Custom name',
    })
  })

  test('heading', () => {
    expect(parseWikiLinkInner('Example#Details')).toEqual({
      target: 'Example',
      heading: 'Details',
    })
  })

  test('heading and alias', () => {
    expect(parseWikiLinkInner('Example#Details|Section name')).toEqual({
      target: 'Example',
      heading: 'Details',
      alias: 'Section name',
    })
  })

  test('heading in current file', () => {
    expect(parseWikiLinkInner('#Details')).toEqual({ target: '', heading: 'Details' })
  })

  test('escaped pipe stays in the target', () => {
    expect(parseWikiLinkInner('a\\|b')).toEqual({ target: 'a|b' })
  })

  test('first unescaped pipe splits the alias', () => {
    expect(parseWikiLinkInner('a|b|c')).toEqual({ target: 'a', alias: 'b|c' })
  })

  test('escaped hash stays in the target', () => {
    expect(parseWikiLinkInner('C\\#sharp')).toEqual({ target: 'C#sharp' })
  })

  test('trailing spaces are trimmed', () => {
    expect(parseWikiLinkInner(' Example ')).toEqual({ target: 'Example' })
  })

  test('empty link is rejected', () => {
    expect(parseWikiLinkInner('  ')).toBeNull()
  })
})

describe('parseWikiLink', () => {
  test('full token at start', () => {
    expect(parseWikiLink('[[Example]]')).toEqual({ target: 'Example' })
  })

  test('token followed by more text', () => {
    expect(parseWikiLink('[[Example|Alias]] and more')).toEqual({
      target: 'Example',
      alias: 'Alias',
    })
  })

  test('single brackets are not wiki links', () => {
    expect(parseWikiLink('[Example]')).toBeNull()
  })

  test('embeds (![[...]]) are not matched', () => {
    expect(parseWikiLink('![[Example]]')).toBeNull()
  })

  test('unterminated token is rejected', () => {
    expect(parseWikiLink('[[Example')).toBeNull()
  })

  test('nested brackets are rejected', () => {
    expect(parseWikiLink('[[a[b]]')).toBeNull()
  })
})

describe('buildNoteIndex / resolveWikiTarget', () => {
  const index = buildNoteIndex([
    file('Example.md'),
    file('Notes/Example.md'),
    file('Projects/Deep/Example.md'),
    file('A/Tie.md'),
    file('Projects/Deep/Tie.md'),
    file('MiXeD.md'),
    file('photo.png'),
  ])

  test('exact path match, case-insensitive', () => {
    expect(resolveWikiTarget('notes/example', index)).toBe('Notes/Example.md')
  })

  test('exact path match with extension', () => {
    expect(resolveWikiTarget('Example.md', index)).toBe('Example.md')
  })

  test('exact path match beats basename match', () => {
    expect(resolveWikiTarget('example', index)).toBe('Example.md')
  })

  test('basename match, case-insensitive', () => {
    expect(resolveWikiTarget('mixed', index)).toBe('MiXeD.md')
  })

  test('longest path wins for ambiguous names', () => {
    expect(resolveWikiTarget('Tie', index)).toBe('Projects/Deep/Tie.md')
  })

  test('unresolved target returns null', () => {
    expect(resolveWikiTarget('Missing', index)).toBeNull()
  })

  test('non-markdown files are ignored', () => {
    expect(resolveWikiTarget('photo', index)).toBeNull()
  })

  test('windows separators are normalized', () => {
    expect(resolveWikiTarget('Notes\\Example', index)).toBe('Notes/Example.md')
  })
})

describe('resolveWikiTarget tie-break', () => {
  test('equal-length paths resolve to tree order', () => {
    const index = buildNoteIndex([file('A/Tie.md'), file('B/Tie.md')])
    expect(resolveWikiTarget('Tie', index)).toBe('A/Tie.md')
  })
})

describe('wikiHref', () => {
  const index = buildNoteIndex([file('Notes/Example.md')])

  test('resolved target', () => {
    const ref = parseWikiLinkInner('Example')!
    expect(wikiHref(ref, resolveWikiTarget(ref.target, index))).toBe('Notes/Example.md')
  })

  test('resolved target with heading is slugified', () => {
    const ref = parseWikiLinkInner('Example#My Section')!
    expect(wikiHref(ref, resolveWikiTarget(ref.target, index))).toBe('Notes/Example.md#my-section')
  })

  test('unresolved target falls back to <target>.md', () => {
    const ref = parseWikiLinkInner('NotYetWritten')!
    expect(wikiHref(ref, resolveWikiTarget(ref.target, index))).toBe('NotYetWritten.md')
  })

  test('unresolved target with heading', () => {
    const ref = parseWikiLinkInner('NotYet#Part One')!
    expect(wikiHref(ref, resolveWikiTarget(ref.target, index))).toBe('NotYet.md#part-one')
  })

  test('current-file heading only', () => {
    const ref = parseWikiLinkInner('#Details')!
    expect(wikiHref(ref, null)).toBe('#details')
  })
})

describe('wikiDisplayName', () => {
  test('alias wins', () => {
    expect(wikiDisplayName(parseWikiLinkInner('Example|Custom name')!)).toBe('Custom name')
  })

  test('base name without extension', () => {
    expect(wikiDisplayName(parseWikiLinkInner('Notes/Example.md')!)).toBe('Example')
  })

  test('heading-only link shows the heading', () => {
    expect(wikiDisplayName(parseWikiLinkInner('#Details')!)).toBe('Details')
  })
})
