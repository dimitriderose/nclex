import { useEffect } from 'react'
import { Link, useParams } from 'react-router-dom'
import { guideEntries, guideTitle, isGuideId } from '../components/guides/guideCatalog'
import { GuideContent } from '../components/guides/GuideContent'
import { GuideDrugs } from '../components/guides/GuideDrugs'
import { GuideLabs } from '../components/guides/GuideLabs'
import { GuideReviewNote } from '../components/guides/GuideReviewNote'
import { GuideSuffixes } from '../components/guides/GuideSuffixes'
import { BackChevron } from '../components/BackChevron'
import '../components/PlaceHeader.css'
import '../styles/Guides.css'

const VIEWS: Partial<Record<string, typeof GuideContent>> = {
  drugs: GuideDrugs,
  labs: GuideLabs,
  drug_suffixes: GuideSuffixes,
}

export function GuidePage() {
  const { guideId = '' } = useParams()

  // The hub's scroll position would otherwise carry over.
  useEffect(() => { document.documentElement.scrollTop = 0 }, [guideId])

  const back = <Link className="back-link" to="/guides"><BackChevron />Guides</Link>

  if (!isGuideId(guideId)) {
    return (
      <div className="guides-page">
        {back}
        <h1>Guide not found</h1>
      </div>
    )
  }

  const View = VIEWS[guideId] ?? GuideContent
  return (
    <div className="guides-page">
      {back}
      <h1>{guideTitle(guideId)}</h1>
      <GuideReviewNote />
      <View key={guideId} entries={guideEntries(guideId)} />
    </div>
  )
}
