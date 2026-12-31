export interface Licence {
  name: string
  url: string
  noncommercial: boolean
}

export const CC_BY: Licence = { name: 'CC BY 4.0', url: 'https://creativecommons.org/licenses/by/4.0/', noncommercial: false }
const CC_BY_NC_SA: Licence = {
  name: 'CC BY-NC-SA 4.0',
  url: 'https://creativecommons.org/licenses/by-nc-sa/4.0/',
  noncommercial: true,
}

// download-books.sh fetches these; unpack-books.sh uses the same keys.
export interface BookInfo {
  key: string
  title: string
  licence: Licence
  /** What the reader saves a student's place, bookmarks and highlights under. Page numbers, so one per edition. */
  contentKey: string
  epubFile: string
  pdfFile: string
}

export const OPENRN_BOOKS: BookInfo[] = [
  {
    key: 'pharmacology',
    title: 'Nursing Pharmacology 3e',
    licence: CC_BY_NC_SA,
    contentKey: 'openrn:pharmacology-3e',
    epubFile: 'Nursing-Pharmacology-Third-Edition-1797958727.epub',
    pdfFile: 'Nursing-Pharmacology-Third-Edition-1797958705.pdf',
  },
  {
    key: 'fundamentals',
    title: 'Nursing Fundamentals 2e',
    licence: CC_BY,
    contentKey: 'openrn:fundamentals',
    epubFile: 'Nursing-Fundamentals-2e-1771870888.epub',
    pdfFile: 'Nursing-Fundamentals-2e-1771870838.pdf',
  },
  {
    key: 'skills',
    title: 'Nursing Skills 2e',
    licence: CC_BY,
    contentKey: 'openrn:skills',
    epubFile: 'Nursing-Skills-2e-1720739235.epub',
    pdfFile: 'Nursing-Skills-2e-1720739301.pdf',
  },
  {
    key: 'mentalhealth',
    title: 'Nursing: Mental Health & Community Concepts 2e',
    licence: CC_BY,
    contentKey: 'openrn:mentalhealth',
    epubFile: 'Nursing-Mental-Health-and-Community-Concepts-2e-1773254138.epub',
    pdfFile: 'Nursing-Mental-Health-and-Community-Concepts-2e-1773254105.pdf',
  },
  {
    key: 'management',
    title: 'Nursing Management & Professional Concepts 2e',
    licence: CC_BY,
    contentKey: 'openrn:management',
    epubFile: 'Nursing-Management-and-Professional-Concepts-2e-1771870794.epub',
    pdfFile: 'Nursing-Management-and-Professional-Concepts-2e-1771870775.pdf',
  },
  {
    key: 'advancedskills',
    title: 'Nursing Advanced Skills 2e',
    licence: CC_BY_NC_SA,
    contentKey: 'openrn:advancedskills-2e',
    epubFile: 'Nursing-Advanced-Skills-Second-Edition-1797959960.epub',
    pdfFile: 'Nursing-Advanced-Skills-Second-Edition-1797959941.pdf',
  },
  {
    key: 'healthalterations',
    title: 'Health Alterations',
    licence: CC_BY,
    contentKey: 'openrn:healthalterations',
    epubFile: 'Health-Alterations-1781195315.epub',
    pdfFile: 'Health-Alterations-1781195254.pdf',
  },
  {
    key: 'healthpromotion',
    title: 'Nursing Health Promotion',
    licence: CC_BY,
    contentKey: 'openrn:healthpromotion',
    epubFile: 'Nursing-Health-Promotion-1781194547.epub',
    pdfFile: 'Nursing-Health-Promotion-1781194476.pdf',
  },
]
