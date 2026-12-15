import { useParams } from '@tanstack/react-router'
import { StudentShell } from '@/features/success/student/StudentShell'
import { StudentHome } from '@/features/success/student/HomePage'
import {
  StudentMission,
  StudentMissions,
  StudentWork,
} from '@/features/success/student/MissionPages'
import { StudentSubmit } from '@/features/success/student/SubmitPage'
import { StudentLeaders, StudentMe } from '@/features/success/student/LeadersPage'

/** The student app's pages (0324): Home, Missions, a mission, Leaders, Me. */
export function StudentHomePage() {
  return <StudentShell tab="home">{(s) => <StudentHome s={s} />}</StudentShell>
}

export function StudentMissionsPage() {
  return <StudentShell tab="missions">{(s) => <StudentMissions s={s} />}</StudentShell>
}

export function StudentMissionPage() {
  const { n } = useParams({ strict: false }) as { n?: string }
  return <StudentShell tab="missions">{(s) => <StudentMission s={s} n={Number(n)} />}</StudentShell>
}

export function StudentLeadersPage() {
  return <StudentShell tab="leaders">{(s) => <StudentLeaders s={s} />}</StudentShell>
}

export function StudentMePage() {
  return <StudentShell tab="me">{(s) => <StudentMe s={s} />}</StudentShell>
}

/** A monthly assignment (0325). */
export function StudentWorkPage() {
  const { id } = useParams({ strict: false }) as { id?: string }
  return <StudentShell tab="missions">{(s) => <StudentWork s={s} id={id ?? ''} />}</StudentShell>
}

/** Sending an assignment (0325). */
export function StudentSubmitPage() {
  const { id } = useParams({ strict: false }) as { id?: string }
  return <StudentShell tab="home">{(s) => <StudentSubmit s={s} id={id ?? ''} />}</StudentShell>
}
