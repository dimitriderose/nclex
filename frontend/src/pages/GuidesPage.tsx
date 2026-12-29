import { Link } from 'react-router-dom'
import { GUIDE_GROUPS, guideTitle } from '../components/guides/guideCatalog'
import { GuideReviewNote } from '../components/guides/GuideReviewNote'
import '../styles/Guides.css'

export function GuidesPage() {
  return (
    <div className="guides-page">
      <h1>Study Guides</h1>
      <GuideReviewNote />
      {GUIDE_GROUPS.map((group) => (
        <section key={group.title}>
          <h2>{group.title}</h2>
          <ul className="guides-list">
            {group.guides.map((id) => (
              <li key={id}>
                <Link to={`/guides/${id}`}>{guideTitle(id)}</Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  )
}
