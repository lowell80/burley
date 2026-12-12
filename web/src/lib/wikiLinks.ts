/**
 * Obsidian-style wiki links.
 *
 *   [[Example]]               -> Example.md (case-insensitive, any folder)
 *   [[Example|Custom name]]   -> alias for the display text
 *   [[Example#Details]]       -> heading anchor inside Example
 *   [[Example#Details|Name]]  -> both
 *   [[#Details]]              -> heading anchor in the current file
 *
 * Short names resolve against a vault-wide note index (set with
 * `setWikiLinkIndex`) so links work the same way they do in Obsidian.
 * Unresolved targets render as links to `<target>.md`, so they light up
 * once the note is created.
 *
 * Escape sequences (`\|`, `\[`, `\#`, `\\`) are honoured inside the link.
 * `![[...]]` embeds are deliberately not matched (they keep rendering as
 * literal text until embeds are implemented).
 */
import type { FlatFile } from './api'
import { isMarkdownPath } from './paths'
import { slugifyHeading } from './outline'

export interface WikiLinkRef {
  /** File portion, "" for `[[#Heading]]` (current file). */
  target: string
  /** Heading text after `#`, if any (before slugification). */
  heading?: string
  /** Display text after `|`, if any. */
  alias?: string
}

/** Matches a full `[[...]]` token at the start of `src`. */
export const WIKI_LINK_TOKEN = /^\[\[([^\[\]\n]+?)\]\]/

/** Matches a full `![[...]]` embed token at the start of `src`. */
export const WIKI_EMBED_TOKEN = /^!\[\[([^\[\]\n]+?)\]\]/

/** Image file extensions that `![[...]]` embeds render as `<img>`. */
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i

export function isImageName(name: string): boolean {
  return IMAGE_EXT.test(name)
}

export interface WikiEmbedRef {
  /** File portion (vault-absolute, like Obsidian embeds). */
  target: string
  /** Size spec from `|300` or `|300x200`, if given. */
  width?: number
  height?: number
}

/** Parse the inner text of a `![[...]]` embed (target + optional size spec). */
export function parseWikiEmbedInner(inner: string): WikiEmbedRef | null {
  let rest = inner
  let width: number | undefined
  let height: number | undefined
  const pipe = splitOnUnescaped(rest, '|')
  if (pipe >= 0) {
    const spec = rest.slice(pipe + 1).trim()
    rest = rest.slice(0, pipe)
    const size = /^(\d+)(?:\s*x\s*(\d+))?$/.exec(spec)
    if (size) {
      width = Number(size[1])
      if (size[2]) height = Number(size[2])
    }
  }
  const target = unescapeMd(rest.trim())
  if (!target) return null
  return { target, width, height }
}

/** Parse a `![[...]]` token at the start of `src`; null if it is not one. */
export function parseWikiEmbed(src: string): WikiEmbedRef | null {
  const match = WIKI_EMBED_TOKEN.exec(src)
  if (!match) return null
  return parseWikiEmbedInner(match[1])
}

/**
 * Parse the inner text of a wiki link (the part between `[[` and `]]`)
 * into target / heading / alias. Returns null for empty links (`[[]]`).
 */
export function parseWikiLinkInner(inner: string): WikiLinkRef | null {
  let rest = inner
  let alias: string | undefined
  const pipe = splitOnUnescaped(rest, '|')
  if (pipe >= 0) {
    alias = unescapeMd(rest.slice(pipe + 1).trim())
    rest = rest.slice(0, pipe)
  }
  let heading: string | undefined
  const hash = splitOnUnescaped(rest, '#')
  if (hash >= 0) {
    heading = unescapeMd(rest.slice(hash + 1).trim())
    rest = rest.slice(0, hash)
  }
  const target = unescapeMd(rest.trim())
  if (!target && !heading) return null
  return { target, heading: heading || undefined, alias: alias || undefined }
}

/** Parse a `[[...]]` token at the start of `src`; null if it is not one. */
export function parseWikiLink(src: string): WikiLinkRef | null {
  const match = WIKI_LINK_TOKEN.exec(src)
  if (!match) return null
  return parseWikiLinkInner(match[1])
}

/** Index of vault notes for wiki link resolution. */
export interface NoteIndex {
  /** Lowercased path (with and without extension) -> path. */
  byPath: Map<string, string>
  /** Lowercased extensionless base name -> paths (tree order). */
  byName: Map<string, string[]>
  /** All files (for `![[...]]` embeds): lowercased path (± extension) -> path. */
  allByPath: Map<string, string>
  /** All files: lowercased extensionless base name -> paths (tree order). */
  allByName: Map<string, string[]>
}

const EMPTY_INDEX: NoteIndex = {
  byPath: new Map(),
  byName: new Map(),
  allByPath: new Map(),
  allByName: new Map(),
}

let currentIndex: NoteIndex = EMPTY_INDEX

/** Build a note index from the vault file list. */
export function buildNoteIndex(files: FlatFile[]): NoteIndex {
  const byPath = new Map<string, string>()
  const byName = new Map<string, string[]>()
  const allByPath = new Map<string, string>()
  const allByName = new Map<string, string[]>()
  for (const file of files) {
    const lower = file.path.toLowerCase()
    allByPath.set(lower, file.path)
    const lowerNoExt = lower.replace(/\.[a-z0-9]+$/, '')
    if (lowerNoExt !== lower) allByPath.set(lowerNoExt, file.path)
    const allName = file.name.replace(/\.[a-z0-9]+$/i, '').toLowerCase()
    const allList = allByName.get(allName)
    if (allList) allList.push(file.path)
    else allByName.set(allName, [file.path])
    if (!isMarkdownPath(file.path)) continue
    byPath.set(lower, file.path)
    byPath.set(lower.replace(/\.(md|markdown|mdown|mkd)$/, ''), file.path)
    const name = file.name.replace(/\.(md|markdown|mdown|mkd)$/i, '').toLowerCase()
    const list = byName.get(name)
    if (list) list.push(file.path)
    else byName.set(name, [file.path])
  }
  return { byPath, byName, allByPath, allByName }
}

/** Register the vault note index used by `resolveWikiTarget` (and renderers). */
export function setWikiLinkIndex(files: FlatFile[]): void {
  currentIndex = buildNoteIndex(files)
}

/**
 * Resolve a wiki link target to a vault path.
 *
 * Exact path wins (case-insensitive, with or without the extension);
 * otherwise the extensionless base name is matched anywhere in the vault.
 * Ambiguous names: the longest path wins, ties broken by tree order.
 */
export function resolveWikiTarget(target: string, noteIndex: NoteIndex = currentIndex): string | null {
  if (!target) return null
  const norm = target.replace(/\\/g, '/').toLowerCase()
  const exact = noteIndex.byPath.get(norm) ?? noteIndex.byPath.get(`${norm}.md`)
  if (exact) return exact
  const base = norm.slice(norm.lastIndexOf('/') + 1)
  const candidates = noteIndex.byName.get(base)
  if (!candidates || candidates.length === 0) return null
  let best = candidates[0]
  for (const candidate of candidates) {
    if (candidate.length > best.length) best = candidate
  }
  return best
}

/**
 * Resolve a `![[...]]` embed target to a vault path (any file type).
 * Vault-absolute like Obsidian: exact path first (case-insensitive, with or
 * without the extension), then the base name anywhere in the vault.
 */
export function resolveEmbedTarget(target: string, noteIndex: NoteIndex = currentIndex): string | null {
  if (!target) return null
  const norm = target.replace(/\\/g, '/').toLowerCase()
  const exact = noteIndex.allByPath.get(norm)
  if (exact) return exact
  const base = norm.slice(norm.lastIndexOf('/') + 1)
  let candidates = noteIndex.allByName.get(base)
  if (!candidates) {
    const noExt = base.replace(/\.[a-z0-9]+$/, '')
    if (noExt !== base) candidates = noteIndex.allByName.get(noExt)
  }
  if (!candidates || candidates.length === 0) {
    // The file list is filtered by the user's enabled file types (images
    // are often disabled), so an explicit extension is trusted as a
    // vault-absolute path — like Obsidian, embeds are path-based.
    if (/\.[a-z0-9]+$/i.test(target)) return target.replace(/\\/g, '/')
    return null
  }
  let best = candidates[0]
  for (const candidate of candidates) {
    if (candidate.length > best.length) best = candidate
  }
  return best
}

/**
 * Vault-relative href for a wiki link: resolved path (or `<target>.md`
 * fallback) plus the slugified heading. `[[#Heading]]` yields a plain
 * in-page `#slug` anchor.
 */
export function wikiHref(ref: WikiLinkRef, resolvedPath: string | null): string {
  const path = resolvedPath ?? (ref.target ? `${ref.target}.md` : '')
  if (!path) return ref.heading ? `#${slugifyHeading(ref.heading)}` : '#'
  return ref.heading ? `${path}#${slugifyHeading(ref.heading)}` : path
}

/** Display text for a wiki link: alias, else the note's base name. */
export function wikiDisplayName(ref: WikiLinkRef): string {
  if (ref.alias) return ref.alias
  if (ref.target) {
    const base = ref.target.slice(ref.target.lastIndexOf('/') + 1)
    return base.replace(/\.(md|markdown|mdown|mkd)$/i, '') || (ref.heading ?? '')
  }
  return ref.heading ?? ''
}

function splitOnUnescaped(src: string, ch: string): number {
  for (let i = 0; i < src.length; i++) {
    if (src[i] === ch && src[i - 1] !== '\\') return i
  }
  return -1
}

/** Strip Markdown backslash escapes from link text. */
function unescapeMd(text: string): string {
  return text.replace(/\\([\\|{}#[\]])/g, '$1')
}
