import { staticData } from '../../data/static-modules'
import type { StaticModule } from '../../services/localstorage-manager'

// The NCLEX Client Needs names used on the Practice page; categories with no guide are left out.
export const GUIDE_GROUPS: { title: string; guides: StaticModule[] }[] = [
  { title: 'Pharmacological Therapies', guides: ['drugs', 'drug_suffixes', 'formulas', 'iv_fluids', 'herbals'] },
  { title: 'Management of Care', guides: ['delegation'] },
  { title: 'Safety and Infection Control', guides: ['infection_control'] },
  { title: 'Reduction of Risk Potential', guides: ['labs', 'diagnostics'] },
  { title: 'Health Promotion and Maintenance', guides: ['development', 'vaccines'] },
  { title: 'Psychosocial Integrity', guides: ['communication', 'health_equity'] },
  { title: 'Test Strategies', guides: ['strategies'] },
]

export function guideTitle(id: StaticModule): string {
  return (staticData[id]._meta as { name: string }).name
}

export function isGuideId(id: string): id is StaticModule {
  return Object.prototype.hasOwnProperty.call(staticData, id)
}

/** A module's entries without its _meta. */
export function guideEntries(id: StaticModule): [string, unknown][] {
  return Object.entries(staticData[id]).filter(([key]) => key !== '_meta')
}
