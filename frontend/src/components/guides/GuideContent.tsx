import { guideLabel } from './guideLabels'

type Section = Record<string, unknown>

function isSection(value: unknown): value is Section {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function Value({ value }: { value: unknown }) {
  if (Array.isArray(value)) {
    return <ul>{value.map((item) => <li key={String(item)}>{String(item)}</li>)}</ul>
  }
  return <>{String(value)}</>
}

function Card({ id, value, heading: Heading }: { id: string; value: unknown; heading: 'h2' | 'h3' }) {
  // An entry's own name is its heading.
  const { name, ...fields } = isSection(value) ? value : ({} as Section)

  return (
    <section className="guide-card">
      <Heading>{typeof name === 'string' ? name : guideLabel(id)}</Heading>
      {isSection(value) ? (
        <dl>
          {Object.entries(fields).map(([key, field]) => (
            <div key={key}>
              <dt>{guideLabel(key)}</dt>
              <dd><Value value={field} /></dd>
            </div>
          ))}
        </dl>
      ) : (
        <Value value={value} />
      )}
    </section>
  )
}

/** Shows a module's entries as cards; an entry holding further entries becomes a group of cards. */
export function GuideContent({ entries }: { entries: [string, unknown][] }) {
  return (
    <div className="guide-cards">
      {entries.map(([key, value]) =>
        isSection(value) && Object.values(value).every(isSection) ? (
          <section key={key} className="guide-group">
            <h2>{guideLabel(key)}</h2>
            <div className="guide-cards">
              {Object.entries(value).map(([id, child]) => <Card key={id} id={id} value={child} heading="h3" />)}
            </div>
          </section>
        ) : (
          <Card key={key} id={key} value={value} heading="h2" />
        ),
      )}
    </div>
  )
}
