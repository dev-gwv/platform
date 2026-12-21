import type { Context } from 'hono'
import { routeLabel } from './route-label'
import type { AppEnv } from '../context'
import { fail } from '../middleware/errors'
import { currentRequestId } from '../middleware/request-id'
import { describeError, log } from './log'
import { reportError } from './error-reporter'

/**
 * The one way a handler runs something that can fail.
 *
 * `.catch(() => null)` at 109 call sites meant every database failure — an
 * outage, a permission refusal, a constraint — collapsed into a 400 with no
 * log line and no id to search for. attempt() keeps the convenient "null on
 * failure" shape for the caller, but:
 *
 *   - logs a structured line with the request id, route, label and pg code
 *   - reports it to the error tracker when one is configured
 *   - sets X-Correlation-Id so the client can quote it back
 *   - turns the codes that MEAN something into the right status instead of 400:
 *       42501 (RLS / not allowed)  -> 403
 *       23505 (unique)             -> 409
 *       23503 (foreign key in use) -> 409
 *       22023 / P0001 (RPC checks) -> 422
 *       23514 "More than is still owed" (0337) -> 409 with its sentence
 *       54000 (a plan limit)       -> 402
 *       connection failures        -> 503
 *
 * `onCode` lets a caller claim a code first (e.g. 23505 -> "that role code is
 * taken") by returning a value; returning undefined falls through.
 */
interface AttemptOptions<C> {
  /** Return a value to claim the code; return undefined to fall through. */
  onCode?: (code: string, err: unknown) => C | undefined
}

/** Codes that are the database saying no on purpose, answered below with 409/422/402. */
const REFUSAL_CODES = new Set(['23505', '23503', '22023', 'P0001', '54000'])

const CONNECTION_CODES =new Set(['08000', '08003', '08006', '57P01', '57P02', '57P03', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'CONNECT_TIMEOUT'])

/** 0337: a payment above an invoice's or a project's balance. */
export function moreThanOwed(code: string | undefined, message: string | undefined): boolean {
  return code === '23514' && /^More than is still owed/.test(message ?? '')
}

export async function attempt<T, C = never>(
  c: Context<AppEnv>,
  label: string,
  fn: () => Promise<T>,
  opts: AttemptOptions<C> = {},
): Promise<T | C | null> {
  try {
    return await fn()
  } catch (err) {
    const requestId = currentRequestId(c)
    const d = describeError(err)
    c.header('X-Correlation-Id', requestId)
    const claimed = d.code && opts.onCode ? opts.onCode(d.code, err) : undefined
    // A refusal the caller answers, or one the database means as an answer
    // (a check, a duplicate, a plan limit), is the studio being told no, not
    // a bug: it is logged, and only a fault of ours goes to Sentry. Every
    // "you have not checked in today" used to email the team as an error.
    // A function's own "not allowed" (42501 raised on purpose) is a refusal
    // too; a row-level security violation is not, it is a policy we got wrong.
    const refused =
      d.code !== undefined &&
      (REFUSAL_CODES.has(d.code) || (d.code === '42501' && !/row-level security/i.test(d.message)) || moreThanOwed(d.code, d.message))
    const answered = claimed !== undefined || refused
    // The route pattern, never the raw path: public links carry their token in it.
    const route = routeLabel(c)
    const line = { requestId, method: c.req.method, path: route, label, code: d.code, message: d.message }
    if (answered) {
      log.warn(line, 'operation refused')
    } else {
      log.error({ ...line, stack: d.stack }, 'operation failed')
      reportError(c.env, err, { requestId, method: c.req.method, path: route, label })
    }
    if (claimed !== undefined) return claimed as C
    switch (d.code) {
      case '42501':
        fail(403, 'You do not have access to this action.')
      // falls through (fail throws)
      case '23505':
        fail(409, 'That already exists.')
      // falls through
      case '23503':
        fail(409, 'That record is still in use and cannot be changed.')
      // falls through
      case '22023':
      case 'P0001':
        fail(422, 'Please check the details and try again.')
      // falls through
      case '23514':
        // Money past what is owed (0337): the database's sentence says how much is left.
        if (moreThanOwed(d.code, d.message)) fail(409, d.message.replace(/^More than is still owed: /, 'That is more than is still owed: '))
        return null
      case '54000':
        // A plan limit (0241): the database's sentence says which and why.
        fail(402, d.message || 'Your plan does not allow more of these. Upgrade to add more.')
      // falls through
      default:
        if (d.code && CONNECTION_CODES.has(d.code)) {
          fail(503, 'The service is temporarily unavailable. Please try again in a moment.')
        }
        return null
    }
  }
}
