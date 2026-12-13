// The app's own interface text, in English or Simplified Chinese. Shared by the main process
// (native dialogs, errors shown in the window) and the renderer.
//
// The English text is the key: t('Log dumps') looks it up in the language's dictionary and falls
// back to the English. Values go in as {name}: t('{n} robots', { n }). A dictionary entry must
// keep every {name} of its key. `npm run i18n` lists the texts a dictionary is missing.
//
// Reports have their own language (Settings.reportLanguage); this is only the app's.

import zhCN from './zh-CN'

export type UiLanguage = 'en' | 'zh-CN'

/** The languages the interface is offered in, as Settings lists them (each in its own language). */
export const UI_LANGUAGES: { code: UiLanguage; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'zh-CN', label: '简体中文' }
]

const DICTIONARIES: Record<UiLanguage, Record<string, string> | null> = {
  en: null,
  'zh-CN': zhCN
}

let current: UiLanguage = 'en'

/**
 * The interface language for `Settings.uiLanguage`: the one chosen, or with none (empty: follow the
 * system), the first of the system's preferred languages the app is offered in, else English.
 * Simplified Chinese is zh, zh-CN, zh-SG or zh-Hans; Traditional Chinese (zh-TW, zh-Hant…) is not.
 */
export function resolveUiLanguage(
  setting: string | undefined,
  preferred: readonly string[]
): UiLanguage {
  if (setting === 'en' || setting === 'zh-CN') return setting
  for (const tag of preferred) {
    const l = tag.toLowerCase()
    if (l === 'en' || l.startsWith('en-')) return 'en'
    if (/^zh(-(hans|cn|sg)(-|$)|$)/.test(l)) return 'zh-CN'
  }
  return 'en'
}

export function setLanguage(lang: UiLanguage): void {
  current = lang
}

export function getLanguage(): UiLanguage {
  return current
}

/** The locale dates and numbers are shown in: the system's in English, else the interface's. */
export function dateLocale(): string | undefined {
  return current === 'en' ? undefined : current
}

export type Vars = Record<string, string | number>

/** t() or en(): text helpers shared with the agent's prompts take one, English by default. */
export type Translate = (text: string, vars?: Vars) => string

function fill(text: string, vars?: Vars): string {
  if (!vars) return text
  return text.replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m))
}

/**
 * Marks `text` for translation where it is defined (a table of labels, say), to be shown with
 * t() where it is drawn, in the language of that moment. Returns it as it is.
 */
export const tl = (text: string): string => text

/** `text` as it is, in English, with `vars` put in: for what the agent reads. */
export const en: Translate = (text, vars) => fill(text, vars)

/** `text` in the interface language, with `vars` put in for its {name}s. */
export function t(text: string, vars?: Vars): string {
  return fill(DICTIONARIES[current]?.[text] ?? text, vars)
}

/**
 * t() for a text that means something else elsewhere: its entry is "context|text", e.g.
 * tc('library', 'Added') is "Added" on the button that put a file in the library, apart from the
 * "Added" column of the Log dumps list.
 */
export function tc(context: string, text: string, vars?: Vars): string {
  return fill(DICTIONARIES[current]?.[`${context}|${text}`] ?? text, vars)
}

/**
 * t() for a count: `one` when n is 1 in English, else `other`. Chinese has one form, kept under
 * `other`. {n} is n.
 */
export function tp(n: number, one: string, other: string, vars?: Vars): string {
  const dict = DICTIONARIES[current]
  const text = dict ? (dict[other] ?? dict[one] ?? (n === 1 ? one : other)) : n === 1 ? one : other
  return fill(text, { n, ...vars })
}
