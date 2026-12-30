import { useLocation } from 'react-router-dom'
import { PillNav } from './PillNav'
import './PlaceHeader.css'

const PLACES = {
  practice: {
    title: 'Practice',
    subtitle: 'Test yourself with new questions.',
    pills: [
      { label: 'Questions', to: '/practice' },
      { label: 'Cases', to: '/ngn' },
      { label: 'Exam', to: '/exam' },
      { label: 'Voice', to: '/voice' },
    ],
  },
  study: {
    title: 'Study',
    subtitle: 'Read, look things up and plan your days.',
    pills: [
      { label: 'Textbooks', to: '/library' },
      { label: 'Guides', to: '/guides' },
      { label: 'Plan', to: '/plan' },
    ],
  },
}

/** The title, subtitle and pills shared by the pages of Practice and of Study. */
export function PlaceHeader({ place }: { place: keyof typeof PLACES }) {
  const { pathname } = useLocation()
  // An admin viewing a student sees their pages under the admin's own tabs.
  if (pathname.startsWith('/admin')) return null
  const { title, subtitle, pills } = PLACES[place]

  return (
    <header className="place-header">
      <h1>{title}</h1>
      <p>{subtitle}</p>
      <PillNav
        label={`${title} pages`}
        // "/" with a practice link is the Questions page too.
        pills={pills.map((pill) => ({ ...pill, active: pathname === pill.to || (pathname === '/' && pill.to === '/practice') }))}
      />
    </header>
  )
}
