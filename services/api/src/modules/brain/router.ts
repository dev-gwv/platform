import { Hono } from 'hono'
import type { AppEnv } from '../../context'
import { chatRoutes } from './routes-chat'
import { setupRoutes } from './routes-setup'

/** The AI brain (0345). `/setup/*` is the studio's own AI key and its API keys. */
export const brainRouter = new Hono<AppEnv>().route('/setup', setupRoutes).route('/', chatRoutes)
