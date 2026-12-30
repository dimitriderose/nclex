import { describe, it, expect } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { GuidesPage } from '../../pages/GuidesPage'
import { GuidePage } from '../../pages/GuidePage'
import { GUIDE_GROUPS } from '../../components/guides/guideCatalog'
import { guideLabel } from '../../components/guides/guideLabels'
import { staticData } from '../../data/static-modules'

const ids = Object.keys(staticData)

function renderAt(path: string) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/guides" element={<GuidesPage />} />
        <Route path="/guides/:guideId" element={<GuidePage />} />
      </Routes>
    </MemoryRouter>,
  )
}

/** Every string and number in a module, with the `unit` beside it where there is one. */
function facts(value: unknown): string[] {
  if (typeof value !== 'object' || value === null) return [String(value)]
  const record = value as Record<string, unknown>
  const unit = record.unit as string | undefined
  return Object.entries(record)
    .filter(([key]) => key !== '_meta')
    .filter(([key]) => !(key === 'unit' && Object.entries(record).some(([k, v]) => k !== 'unit' && String(v).includes(unit!))))
    .flatMap(([, child]) => facts(child))
}

describe('GuidesPage', () => {
  it('lists every guide once, under its category', () => {
    renderAt('/guides')

    expect(screen.getByRole('heading', { level: 1, name: 'Study' })).toBeInTheDocument()
    expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(
      GUIDE_GROUPS.map((g) => g.title),
    )
    const links = screen.getAllByRole('link').filter((a) => !a.closest('.pill-nav')).map((a) => a.getAttribute('href'))
    expect(links.sort()).toEqual(ids.map((id) => `/guides/${id}`).sort())
    const safety = screen.getByRole('heading', { name: 'Safety and Infection Control' }).closest('section')!
    expect(within(safety).getByRole('link', { name: 'Infection Control & Precautions' })).toBeInTheDocument()
  })

  it('opens a guide and leads back', async () => {
    renderAt('/guides')
    await userEvent.click(screen.getByRole('link', { name: 'Critical Lab Values' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Critical Lab Values' })).toBeInTheDocument()

    await userEvent.click(screen.getByRole('link', { name: 'Guides' }))
    expect(screen.getByRole('heading', { level: 1, name: 'Study' })).toBeInTheDocument()
  })
})

describe('GuidePage', () => {
  it.each(ids)('shows every fact of %s with no raw keys', (id) => {
    const { container } = renderAt(`/guides/${id}`)
    // Suffix examples are joined in one cell, so look for substrings.
    const text = container.textContent!

    for (const fact of facts(staticData[id as keyof typeof staticData])) {
      expect(text).toContain(fact)
    }
    expect(text).not.toContain('_')
    const levels = screen.getAllByRole('heading').map((h) => Number(h.tagName[1]))
    expect(levels[0]).toBe(1)
    levels.slice(1).forEach((level, i) => expect(level - levels[i]).toBeLessThanOrEqual(1))
  })

  it.each(['nothing', 'constructor'])('says when there is no guide called %s', (id) => {
    renderAt(`/guides/${id}`)
    expect(screen.getByRole('heading', { name: 'Guide not found' })).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Guides' })).toHaveAttribute('href', '/guides')
  })

  it('searches the labs by name', async () => {
    renderAt('/guides/labs')
    const search = screen.getByRole('searchbox', { name: 'Search labs by name' })

    await userEvent.type(search, 'potas')
    expect(screen.getByRole('status')).toHaveTextContent('1 test')
    const row = screen.getByRole('row', { name: /Potassium/ })
    expect(row).toHaveTextContent('Normal 3.5-5.0 mEq/L')
    expect(row).toHaveTextContent('Critical low <2.5')
    expect(row).toHaveTextContent('Critical high >6.5')
    expect(screen.queryByRole('rowheader', { name: /Sodium/ })).not.toBeInTheDocument()

    await userEvent.clear(search)
    await userEvent.type(search, 'zzz')
    expect(screen.getByRole('status')).toHaveTextContent('No matches. Try another name.')
    expect(screen.queryByRole('table')).not.toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(screen.getByRole('status')).toHaveTextContent('21 tests')
    expect(search).toHaveFocus()
  })

  it('shows male and female ranges', () => {
    renderAt('/guides/labs')
    expect(screen.getByRole('row', { name: /Hemoglobin/ })).toHaveTextContent('Normal Male 14-18 g/dLFemale 12-16 g/dL')
  })

  it('says where a test has no critical value, and writes other values in full', () => {
    renderAt('/guides/labs')
    expect(screen.getByRole('row', { name: /BUN/ })).toHaveTextContent('None listedNone listed')
    expect(screen.getByRole('row', { name: /INR/ })).toHaveTextContent('Therapeutic warfarin: 2.0-3.0. Mechanical valve: 2.5-3.5.')
  })

  it('names the drug list after nobody', () => {
    renderAt('/guides/drugs')
    expect(screen.getByRole('heading', { level: 1, name: 'High-Yield Drug List' })).toBeInTheDocument()
    expect(document.body).not.toHaveTextContent('Linda')
  })

  it('has a table of suffixes', () => {
    renderAt('/guides/drug_suffixes')
    expect(screen.getByRole('row', { name: /-pril/ })).toHaveTextContent('lisinopril, enalapril, captopril')
  })

  it.each(['/guides', '/guides/labs', '/guides/infection_control'])('says on %s that no nurse has reviewed it', (path) => {
    renderAt(path)
    expect(screen.getByText(/A nurse has not\s+reviewed them/)).toBeInTheDocument()
  })

  it('shows the note on a suffix that has one', () => {
    renderAt('/guides/drug_suffixes')
    expect(screen.getByRole('row', { name: /-thromycin/ })).toHaveTextContent('-mycin alone does not mean macrolide')
    expect(screen.getByRole('row', { name: /-apine\/-peridone/ })).toHaveTextContent('Check the whole name')
    expect(screen.getByRole('row', { name: /-pril/ }).querySelector('.guide-note')).toBeNull()
  })

  it.each([
    ['infection_control', 'heading', 'COVID-19'],
    ['infection_control', 'term', 'C. diff hand hygiene'],
    ['diagnostics', 'term', 'Conditional'],
  ])('labels the entry in %s as a %s reading %s', (id, role, label) => {
    renderAt(`/guides/${id}`)
    const found = screen.getAllByRole(role).map((el) => el.textContent)
    expect(found).toContain(label)
  })

  it('labels the magnesium sulfate value', () => {
    renderAt('/guides/labs')
    expect(screen.getByRole('row', { name: /Magnesium/ })).toHaveTextContent('During magnesium sulfate: 4-7 mEq/L')
  })

  describe('drugs', () => {
    const search = () => screen.getByRole('searchbox', { name: 'Search drugs' })
    const names = () => screen.queryAllByRole('term').map((t) => t.textContent)

    it.each([
      ['name', 'METOPROLOL', 'metoprolol'],
      ['category', 'urologic', 'tamsulosin'],
      ['subcategory', 'beta-blockers', 'atenolol'],
      ['NCLEX focus', 'reye syndrome', 'aspirin'],
      ['name typed with a curly apostrophe', 'john’s', "St. John's Wort"],
    ])('searches by %s', async (_, query, expected) => {
      renderAt('/guides/drugs')
      await userEvent.type(search(), query)
      expect(names()).toContain(expected)
      expect(names().length).toBeLessThan(30)
    })

    it('filters by category, counting the matches', async () => {
      renderAt('/guides/drugs')
      expect(screen.getByRole('status')).toHaveTextContent('304 drugs')

      await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Category' }), 'Hematologic')
      expect(screen.getByRole('status')).toHaveTextContent('6 drugs')
      expect(screen.getAllByRole('heading', { level: 2 }).map((h) => h.textContent)).toEqual(['Hematologic'])
      // This category's subcategories are blank in the data.
      expect(screen.queryByRole('heading', { level: 3 })).not.toBeInTheDocument()

      await userEvent.type(search(), 'metoprolol')
      expect(screen.getByRole('status')).toHaveTextContent('No matches')
      expect(names()).toEqual([])
    })

    it('says 1 drug for a single match', async () => {
      renderAt('/guides/drugs')
      await userEvent.type(search(), 'nirsevimab')
      expect(screen.getByRole('status')).toHaveTextContent(/^1 drug$/)
    })
  })
})

describe('guideLabel', () => {
  it.each([
    ['critical_low', 'Critical low'],
    ['iv_drip_rate', 'IV drip rate'],
    ['infant_0-1', 'Infant (0-1)'],
    ['formal_11+', 'Formal (11+)'],
    ['ABG_PaCO2', 'ABG PaCO2'],
    ['aPTT', 'aPTT'],
    ['D5_0.45NS', 'D5 0.45% NS'],
    ['constructor', 'Constructor'],
  ])('writes %s as %s', (key, label) => {
    expect(guideLabel(key)).toBe(label)
  })
})
