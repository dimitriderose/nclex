export function GuideSuffixes({ entries }: { entries: [string, unknown][] }) {
  return (
    <table className="guide-table" role="table">
      <thead role="rowgroup">
        <tr role="row">
          <th scope="col" role="columnheader">Suffix</th>
          <th scope="col" role="columnheader">Drug class</th>
          <th scope="col" role="columnheader">Examples</th>
        </tr>
      </thead>
      <tbody role="rowgroup">
        {entries.map(([suffix, value]) => {
          const { class: drugClass, examples, note } = value as { class: string; examples: string[]; note?: string }
          return (
            <tr key={suffix} role="row">
              <th scope="row" role="rowheader">{suffix}</th>
              <td role="cell" data-label="Drug class">
                {drugClass}
                {note && <p className="guide-note">{note}</p>}
              </td>
              <td role="cell" data-label="Examples">{examples.join(', ')}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
