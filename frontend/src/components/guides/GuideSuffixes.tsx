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
          const { class: drugClass, examples } = value as { class: string; examples: string[] }
          return (
            <tr key={suffix} role="row">
              <th scope="row" role="rowheader">{suffix}</th>
              <td role="cell" data-label="Drug class">{drugClass}</td>
              <td role="cell" data-label="Examples">{examples.join(', ')}</td>
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}
