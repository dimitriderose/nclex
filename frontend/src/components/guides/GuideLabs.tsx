import { useRef, useState } from 'react'
import { StudyIcon } from '../StudyIcons'
import { guideLabel } from './guideLabels'
import './GuideLabs.css'

interface Lab {
  unit?: string
  normal?: string
  male?: string
  female?: string
  critical_low?: string
  critical_high?: string
  [other: string]: string | undefined
}

function Critical({ label, value }: { label: string; value: string | undefined }) {
  return (
    <td role="cell" className={value ? 'lab-critical' : 'lab-critical lab-none'}>
      {value ? (
        <span className="lab-chip">
          <span className="lab-chip-label">{label} </span>
          {value}
        </span>
      ) : 'None listed'}
    </td>
  )
}

function LabRow({ name, lab }: { name: string; lab: Lab }) {
  const { normal, male, female, critical_low, critical_high, ...other } = lab
  // The unit is left out: every test's own values carry it.
  const notes = Object.entries(other).filter(([key]) => key !== 'unit').map(([key, value]) => {
    const note = `${guideLabel(key)}: ${value}`
    return note.endsWith('.') ? note : `${note}.`
  })

  // The roles keep the table readable as one when the phone layout restyles it.
  return (
    <tr role="row">
      <th scope="row" role="rowheader">{name}</th>
      <td role="cell" className="lab-normal">
        <span className="lab-inline-label">Normal </span>
        <strong>
          {normal ?? (
            <>
              <span>Male {male}</span>
              <span>Female {female}</span>
            </>
          )}
        </strong>
      </td>
      <Critical label="Critical low" value={critical_low} />
      <Critical label="Critical high" value={critical_high} />
      <td role="cell" className="lab-other">{notes.join(' ')}</td>
    </tr>
  )
}

export function GuideLabs({ entries }: { entries: [string, unknown][] }) {
  const [query, setQuery] = useState('')
  const box = useRef<HTMLInputElement>(null)
  const wanted = query.trim().toLowerCase()
  const rows = entries
    .map(([key, lab]) => ({ key, name: guideLabel(key), lab: lab as Lab }))
    .filter((row) => row.name.toLowerCase().includes(wanted))

  return (
    <div className="labs">
      <div className="labs-search">
        <StudyIcon name="search" />
        <input
          ref={box}
          type="search"
          aria-label="Search labs by name"
          placeholder="Search labs by name"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        {query && (
          <button type="button" aria-label="Clear search" onClick={() => { setQuery(''); box.current?.focus() }}>
            <StudyIcon name="close" />
          </button>
        )}
      </div>
      <p className={rows.length === 0 ? 'labs-count labs-empty' : 'labs-count'} role="status">
        {rows.length === 0 ? 'No matches. Try another name.' : `${rows.length} ${rows.length === 1 ? 'test' : 'tests'}`}
      </p>
      {rows.length > 0 && (
        <table className="labs-table" role="table">
          <thead role="rowgroup">
            <tr role="row">
              {['Test', 'Normal', 'Critical low', 'Critical high', 'Other values'].map((column) => (
                <th key={column} scope="col" role="columnheader">{column}</th>
              ))}
            </tr>
          </thead>
          <tbody role="rowgroup">
            {rows.map((row) => <LabRow key={row.key} name={row.name} lab={row.lab} />)}
          </tbody>
        </table>
      )}
    </div>
  )
}
