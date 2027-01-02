// A stop counts only before a space, so "2.5 mg" stays whole.
export const SENTENCE = /\S[\s\S]*?(?:[.!?]["'”’)\]]*(?=\s)|$)/g
