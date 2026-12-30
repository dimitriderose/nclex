import { ExamSimulation } from '../components/ExamSimulation'
import { PlaceHeader } from '../components/PlaceHeader'

export function ExamPage() {
  return <ExamSimulation header={<PlaceHeader place="practice" />} />
}
