/**
 * A card's words as they are to be spoken. Claude writes them, so they may carry markdown, which
 * a device voice would read out. Abbreviations and symbols are left as written: the app's own
 * speech service says them properly.
 */
export function plainSpeech(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`+/g, '')
    .replace(/(\*\*|__)(?=\S)(.+?)\1/g, '$2')
    .replace(/(?<![\w*])\*(?=\S)([^*\n]+?)\*(?![\w*])/g, '$1')
    .replace(/(?<![\w_])_(?=\S)([^_\n]+?)_(?![\w_])/g, '$1')
    .split('\n')
    .map((line) => line.replace(/^\s*(#{1,6}|[-*•]|\d+\.)\s+/, '').trim())
    .filter(Boolean)
    .map((line) => (/[.!?:;,]$/.test(line) ? line : `${line}.`))
    .join(' ')
}
