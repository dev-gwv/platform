import { Hono } from 'hono'
import type { AppEnv } from '../../context'
import { requireAuth } from '../../middleware/auth'
import { requireModule } from '../../middleware/permissions'
import { batchesRoutes } from './routes-batches'
import { membersRoutes } from './routes-members'
import { missionsRoutes } from './routes-missions'
import { assignmentsRoutes } from './routes-assignments'

/**
 * The Success Tracker for the studio (0324), at /success: programs, batches,
 * missions, students and attendance. Owners and admins by default (the
 * success_tracker module); every write also needs its edit action. The
 * student app's own API is ./routes-student.ts, under /public/success.
 */
export const successRouter = new Hono<AppEnv>()
  .use('*', requireAuth)
  .use('*', requireModule('success_tracker'))
  .route('/', batchesRoutes)
  .route('/', missionsRoutes)
  .route('/', membersRoutes)
  .route('/', assignmentsRoutes)

export { studentRouter as publicSuccessRouter } from './routes-student'
