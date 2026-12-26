import { Hono } from 'hono'
import type { AppEnv } from '../../context'
import { requireAuth } from '../../middleware/auth'
import { requireModule } from '../../middleware/permissions'
import { batchesRoutes } from './routes-batches'
import { membersRoutes } from './routes-members'
import { missionsRoutes } from './routes-missions'
import { assignmentsRoutes } from './routes-assignments'
import { certificatesRoutes } from './routes-certificates'
import { remindersRoutes } from './routes-reminders'

/**
 * The Success Tracker for the studio (0324), at /success: programs, batches,
 * missions, students and attendance, assignments, certificates and WhatsApp
 * reminders (0349). Owners and admins by default (the success_tracker
 * module); every write also needs its edit action. The student app's own API
 * is ./routes-student.ts, under
 * /public/success -- its sign-in, a certificate's public check and a join
 * link's first screen need no session; everything else there needs the
 * student's own.
 */
export const successRouter = new Hono<AppEnv>()
  .use('*', requireAuth)
  .use('*', requireModule('success_tracker'))
  .route('/', batchesRoutes)
  .route('/', missionsRoutes)
  .route('/', membersRoutes)
  .route('/', assignmentsRoutes)
  .route('/', certificatesRoutes)
  .route('/', remindersRoutes)

export { studentRouter as publicSuccessRouter } from './routes-student'
