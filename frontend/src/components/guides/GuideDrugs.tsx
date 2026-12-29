import { useState } from 'react'
import type { NCLEXDrug } from '../../data/nclex-drugs'

// Phone keyboards type a curly apostrophe.
const normalize = (text: string) => text.toLowerCase().replace(/’/g, "'")

/** Category -> subcategory -> drugs, in the order of the data. A blank subcategory is kept as ''. */
function group(drugs: NCLEXDrug[]) {
  const categories = new Map<string, Map<string, NCLEXDrug[]>>()
  for (const drug of drugs) {
    const subcategories = categories.get(drug.category) ?? new Map<string, NCLEXDrug[]>()
    categories.set(drug.category, subcategories)
    subcategories.set(drug.subcategory, [...(subcategories.get(drug.subcategory) ?? []), drug])
  }
  return categories
}

export function GuideDrugs({ entries }: { entries: [string, unknown][] }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('')
  const drugs = entries.map(([, drug]) => drug as NCLEXDrug)
  const categories = [...new Set(drugs.map((d) => d.category))]
  const wanted = normalize(query.trim())
  const matches = drugs.filter(
    (d) =>
      (!category || d.category === category) &&
      [d.name, d.category, d.subcategory, d.nclex_focus].some((field) => normalize(field).includes(wanted)),
  )

  return (
    <>
      <div className="guide-filters">
        <label>
          Search drugs
          <input
            type="search"
            placeholder="Name, class or NCLEX focus"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <label>
          Category
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">All categories</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
        </label>
      </div>
      <p className="guide-count" role="status">
        {matches.length === 0
          ? 'No matches. Try another search or category.'
          : `${matches.length} ${matches.length === 1 ? 'drug' : 'drugs'}`}
      </p>
      {[...group(matches)].map(([name, subcategories]) => (
        <section key={name} className="guide-drug-category">
          <h2>{name}</h2>
          {[...subcategories].map(([subcategory, list]) => (
            <div key={subcategory} className="guide-card">
              {subcategory && <h3>{subcategory}</h3>}
              <dl className="guide-drugs">
                {list.map((drug) => (
                  <div key={drug.name}>
                    <dt>{drug.name}</dt>
                    <dd>{drug.nclex_focus}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </section>
      ))}
    </>
  )
}
