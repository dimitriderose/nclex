import { Link } from 'react-router-dom'
import { GUIDE_GROUPS, guideTitle } from '../components/guides/guideCatalog'
import { GuideReviewNote } from '../components/guides/GuideReviewNote'
import { PlaceHeader } from '../components/PlaceHeader'
import { StudyIcon } from '../components/StudyIcons'
import '../styles/Guides.css'

export function GuidesPage() {
  return (
    <>
      <PlaceHeader place="study" />
      <div className="guides-page">
        <GuideReviewNote />
        <div className="guides-groups">
          {GUIDE_GROUPS.map((group) => (
            <section key={group.title}>
              <h2>{group.title}</h2>
              <ul className="guides-list">
                {group.guides.map((id) => (
                  <li key={id}>
                    <Link to={`/guides/${id}`}>
                      {guideTitle(id)}
                      <StudyIcon name="right" size={19} />
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
    </>
  )
}
