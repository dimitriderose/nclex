import { useState } from 'react'
import { guideLabel } from './guideLabels'

interface Lab {
  unit?: string
  normal?: string
  male?: string
  female?: string
  critical_low?: string
  critical_high?: string
  [other: string]: string | undefined
}

function Values({ values }: { values: [string, string | undefined][] }) {
  const present = values.filter(([, value]) => value !== undefined)
  if (present.length === 0) return null
  return (
    <div>
      {present.map(([label, value]) => (
        <div key={label}>
          <span className="guide-value-label">{label}:</span> {value}
        </div>
      ))}
    </div>
  )
}

function LabRow({ name, lab }: { name: string; lab: Lab }) {
  const { unit, normal, male, female, critical_low, critical_high, ...other } = lab
  const values = [normal, male, female, critical_low, critical_high, ...Object.values(other)]
  // Named under the test only when some value doesn't carry its unit.
  const showUnit = unit !== undefined && values.some((v) => v !== undefined && !v.includes(unit))

  // The roles keep the table readable as one when the phone layout restyles it.
  return (
    <tr role="row">
      <th scope="row" role="rowheader">
        {name}
        {showUnit && <span className="guide-unit">Unit: {unit}</span>}
      </th>
      <td role="cell" data-label="Normal">
        {normal ?? <Values values={[['Male', male], ['Female', female]]} />}
      </td>
      <td role="cell" data-label="Critical">
        {(critical_low || critical_high) && <Values values={[['Low', critical_low], ['High', critical_high]]} />}
      </td>
      <td role="cell" data-label="Other values">
        {Object.keys(other).length > 0 && (
          <Values values={Object.entries(other).map(([key, value]) => [guideLabel(key), value])} />
        )}
      </td>
    </tr>
  )
}

export function GuideLabs({ entries }: { entries: [string, unknown][] }) {
  const [query, setQuery] = useState('')
  const wanted = query.trim().toLowerCase()
  const rows = entries
    .map(([key, lab]) => ({ key, name: guideLabel(key), lab: lab as Lab }))
    .filter((row) => row.name.toLowerCase().includes(wanted))

  return (
    <>
      <div className="guide-filters">
        <label>
          Search labs by name
          <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>
      <p className="guide-count" role="status">
        {rows.length === 0 ? 'No matches. Try another name.' : `${rows.length} ${rows.length === 1 ? 'test' : 'tests'}`}
      </p>
      {rows.length > 0 && (
        <table className="guide-table" role="table">
          <thead role="rowgroup">
            <tr role="row">
              <th scope="col" role="columnheader">Test</th>
              <th scope="col" role="columnheader">Normal</th>
              <th scope="col" role="columnheader">Critical</th>
              <th scope="col" role="columnheader">Other values</th>
            </tr>
          </thead>
          <tbody role="rowgroup">
            {rows.map((row) => <LabRow key={row.key} name={row.name} lab={row.lab} />)}
          </tbody>
        </table>
      )}
    </>
  )
}
