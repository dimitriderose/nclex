// download-books.sh fetches these; unpack-books.sh uses the same keys.
export interface BookInfo {
  key: string
  title: string
  source: string
  epubFile: string
  pdfFile: string
}

export const OPENRN_BOOKS: BookInfo[] = [
  {
    key: 'pharmacology',
    title: 'Nursing Pharmacology',
    source: 'OpenRN (CC-BY 4.0)',
    epubFile: 'Nursing-Pharmacology-1714529271.epub',
    pdfFile: 'Nursing-Pharmacology-1714529312.pdf',
  },
  {
    key: 'fundamentals',
    title: 'Nursing Fundamentals 2e',
    source: 'OpenRN (CC-BY 4.0)',
    epubFile: 'Nursing-Fundamentals-2e-1771870888.epub',
    pdfFile: 'Nursing-Fundamentals-2e-1771870838.pdf',
  },
  {
    key: 'skills',
    title: 'Nursing Skills 2e',
    source: 'OpenRN (CC-BY 4.0)',
    epubFile: 'Nursing-Skills-2e-1720739235.epub',
    pdfFile: 'Nursing-Skills-2e-1720739301.pdf',
  },
  {
    key: 'mentalhealth',
    title: 'Nursing: Mental Health & Community Concepts 2e',
    source: 'OpenRN (CC-BY 4.0)',
    epubFile: 'Nursing-Mental-Health-and-Community-Concepts-2e-1773254138.epub',
    pdfFile: 'Nursing-Mental-Health-and-Community-Concepts-2e-1773254105.pdf',
  },
  {
    key: 'management',
    title: 'Nursing Management & Professional Concepts 2e',
    source: 'OpenRN (CC-BY 4.0)',
    epubFile: 'Nursing-Management-and-Professional-Concepts-2e-1771870794.epub',
    pdfFile: 'Nursing-Management-and-Professional-Concepts-2e-1771870775.pdf',
  },
  {
    key: 'advancedskills',
    title: 'Nursing Advanced Skills',
    source: 'OpenRN (CC-BY 4.0)',
    epubFile: 'Nursing-Advanced-Skills-1720731356.epub',
    pdfFile: 'Nursing-Advanced-Skills-1720731398.pdf',
  },
]
