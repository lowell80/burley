// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, test } from 'vitest'
import type { FlatFile } from './api'
import { renderMarkdown } from './markdown'
import { setWikiLinkIndex } from './wikiLinks'

function file(path: string): FlatFile {
  return { path, name: path.split('/').pop() ?? path, modTime: 0, size: 0 }
}

describe('wiki link rendering', () => {
  beforeEach(() => {
    setWikiLinkIndex([
      file('Example.md'),
      file('Notes/Feature Tour.md'),
      file('equations.md'),
      file('_attachments/Screenshot_20260717-080810.webp'),
      file('notes/img/banner.png'),
      file('data.csv'),
    ])
  })

  afterEach(() => {
    setWikiLinkIndex([])
  })

  test('resolves a short name to its vault path', () => {
    const html = renderMarkdown('See [[Example]].')
    expect(html).toContain('href="Example.md"')
    expect(html).toContain('class="burley-wiki-link"')
  })

  test('renders the alias as the display text', () => {
    const html = renderMarkdown('[[Example|Custom name]]')
    expect(html).toContain('>Custom name</a>')
    expect(html).toContain('href="Example.md"')
  })

  test('slugifies the heading anchor', () => {
    const html = renderMarkdown('[[Example#My Section]]')
    expect(html).toContain('href="Example.md#my-section"')
  })

  test('alias plus heading', () => {
    const html = renderMarkdown('[[Example#My Section|Section name]]')
    expect(html).toContain('href="Example.md#my-section"')
    expect(html).toContain('>Section name</a>')
  })

  test('path-qualified target resolves through the index', () => {
    const html = renderMarkdown('[[notes/Feature Tour|the tour]]')
    expect(html).toContain('href="Notes/Feature Tour.md"')
    expect(html).toContain('>the tour</a>')
  })

  test('unresolved target keeps the .md fallback and dimmed class', () => {
    const html = renderMarkdown('[[Not Written Yet]]')
    expect(html).toContain('href="Not Written Yet.md"')
    expect(html).toContain('burley-wiki-link-unresolved')
  })

  test('current-file heading renders a bare in-page anchor', () => {
    const html = renderMarkdown('Jump to [[#Details]].')
    expect(html).toContain('href="#details"')
  })

  test('unresolved embeds stay literal', () => {
    const html = renderMarkdown('![[Not There.png]]')
    expect(html).not.toContain('<a')
    expect(html).not.toContain('<img')
    expect(html).toContain('![[Not There.png]]')
  })

  test('code spans keep the raw token', () => {
    const html = renderMarkdown('`[[Example]]`')
    expect(html).not.toContain('<a')
    expect(html).toContain('[[Example]]')
  })

  test('html in the alias is escaped', () => {
    const html = renderMarkdown('[[Example|<b>bold</b>]]')
    expect(html).toContain('&lt;b&gt;bold&lt;/b&gt;')
    expect(html).not.toContain('<b>bold</b></a>')
  })

  test('image embed renders an img with the vault path', () => {
    const html = renderMarkdown('![[banner.png]]')
    expect(html).toContain('<img')
    expect(html).toContain('src="notes/img/banner.png"')
  })

  test('path-qualified image embed', () => {
    const html = renderMarkdown('![[_attachments/Screenshot_20260717-080810.webp]]')
    expect(html).toContain('src="_attachments/Screenshot_20260717-080810.webp"')
  })

  test('embed width spec becomes a max-width style', () => {
    const html = renderMarkdown('![[banner.png|300]]')
    expect(html).toContain('max-width: 300px')
  })

  test('embed width x height spec', () => {
    const html = renderMarkdown('![[banner.png|300x200]]')
    expect(html).toContain('max-width: 300px')
    expect(html).toContain('max-height: 200px')
  })

  test('unresolved image embed stays literal and dimmed', () => {
    const html = renderMarkdown('![[Missing.png]]')
    expect(html).not.toContain('<img')
    expect(html).toContain('burley-wiki-embed-unresolved')
    expect(html).toContain('![[Missing.png]]')
  })

  test('note embed renders as a link, not transclusion', () => {
    const html = renderMarkdown('![[Feature Tour]]')
    expect(html).toContain('<a')
    expect(html).toContain('href="Notes/Feature Tour.md"')
    expect(html).not.toContain('<img')
  })

  test('non-image asset embed renders as a link', () => {
    const html = renderMarkdown('![[data.csv]]')
    expect(html).toContain('<a')
    expect(html).toContain('href="data.csv"')
    expect(html).not.toContain('<img')
  })

  test('code spans keep the raw embed token', () => {
    const html = renderMarkdown('`![[banner.png]]`')
    expect(html).not.toContain('<img')
    expect(html).toContain('![[banner.png]]')
  })
})
