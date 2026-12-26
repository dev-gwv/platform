import { Hono } from 'hono'
import type { TransactionSql } from 'postgres'
import * as Sentry from '@sentry/bun'
import { attendanceSweepResult, cronRun, cronRunResult, messagesCronResult } from '@ipc/contracts'
import type { AppEnv } from '../../context'
import { fail } from '../../middleware/errors'
import { requireAuth } from '../../middleware/auth'
import { withService, withUser } from '../../lib/db'
import { attempt } from '../../lib/attempt'
import { timingSafeEqual } from '../../lib/crypto'
import { describeError, log } from '../../lib/log'
import { reportError } from '../../lib/error-reporter'
import { currentRequestId } from '../../middleware/request-id'
import { drainOutbox } from '../../lib/outbox'
import { drainMessages } from '../../lib/messaging'
import { runOnboardingNudges } from '../../lib/onboarding'
import { runMorningEmails } from '../../lib/morning-email'
import { runWeeklyEmails } from '../../lib/weekly-email'
import { runAccessEmails } from '../../lib/access-email'
import { runAlertEmails } from '../../lib/alert-email'
import { syncDiamondSheet } from '../../lib/diamond-sheet'
import { automaticEmailOff } from '../../lib/email'
import { pruneIdlePageTokens } from '../../lib/meta'
import { secretBoxReady } from '../../lib/secret-box'
import { metaConnectUrl } from '../webhooks/router'
import { runSequenceSends } from '../../lib/sequence-sender'
import { drainSupportCalls, queueDailySummary } from '../../lib/support-call-store'
import { syncSupportCalendar } from '../../lib/support-calendar-sync'
import { runTicketAssistant } from '../../lib/support-ticket-store'
import { drainSheet } from '../../lib/sheet-sync-store'
import { drainPush } from '../../lib/push-store'
import { autoCloseTickets, queueWeeklySummary } from '../../lib/support-ticket-followups'
import { sweepSupportChats } from '../../lib/support-chat-store'
import { runSuccessSync } from '../success/sync'
import { queueDueReminders } from '../success/reminders-auto'

/**
 * Cron ingress. Authenticated ONLY by a shared secret compared in constant
 * time. Generators are idempotent + support dry_run (?dry=1). No user context.
 *
 * The run history is readable by the studio owner (RLS: cron_runs_select_owner)
 * and by platform admins (cron_runs_select_platform), under a normal session.
 *
 * ── Why these are wrapped in Sentry.withMonitor ──────────────────────────
 *
 * The callers are two `curlimages/curl` containers running a shell loop, and
 * both end their request with `|| true`. That is deliberate — a failed tick
 * must not kill the loop — but it means a job that returns 500 every night
 * looks exactly like a job that works. `cron-attendance` went further and was
 * never started at all: it sat in the compose file for months, the nightly
 * absent sweep never fired once, and nothing anywhere said so.
 *
 * A check-in raised from INSIDE the handler cannot have that failure mode. It
 * reports ok/error per run, and — the part that matters — Sentry raises a
 * MISSED check-in when the expected time passes with no run at all. That
 * covers the container being down, the secret being wrong, the API being
 * unreachable and the service never having been started, none of which the
 * job itself is in a position to report.
 *
 * A dry run deliberately does NOT check in: `?dry=1` is a human poking the
 * endpoint, and counting it as the night's run would mark a missed job
 * healthy.
 */
export const cronRouter = new Hono<AppEnv>()
  .post('/reminders', async (c) => {
    const provided = c.req.header('x-cron-secret') ?? ''
    const expected = c.env.CRON_SECRET ?? ''
    if (!expected || !timingSafeEqual(provided, expected)) fail(401, 'Unauthorized.')

    const dryRun = c.req.query('dry') === '1'
    // Hourly, from a `sleep 3600` loop rather than a real crontab, so the tick
    // drifts a little each day. An interval schedule with a generous margin
    // matches that; a crontab string would report a miss every few weeks for
    // no reason and train everyone to ignore it.
    const run = <T>(fn: () => T): T =>
      dryRun
        ? fn()
        : Sentry.withMonitor('crm-followup-cron', fn, {
            schedule: { type: 'interval', value: 1, unit: 'hour' },
            checkinMargin: 10,
            maxRuntime: 10,
            timezone: 'Etc/UTC',
          })

    // Each job runs in its own transaction and its own try. It used to be one
    // transaction for the lot, so a single failing reminder function rolled
    // back every other one (and the outbox's "sent" marks with them) and the
    // whole hour did nothing. Now a failure is logged and reported, the rest
    // carry on, and the monitor still records the run as an error.
    const failedSteps: string[] = []
    const step = async <T>(label: string, fallback: T, fn: () => Promise<T>): Promise<T> => {
      try {
        return await fn()
      } catch (err) {
        failedSteps.push(label)
        const d = describeError(err)
        const requestId = currentRequestId(c)
        log.error({ requestId, path: c.req.path, label: `cron.reminders.${label}`, code: d.code, message: d.message, stack: d.stack }, 'cron step failed')
        reportError(c.env, err, { requestId, method: c.req.method, path: c.req.path, label: `cron.reminders.${label}` })
        return fallback
      }
    }
    const summaryOf = (label: string, fnName: string) =>
      step<unknown>(label, {}, () =>
        withService(c.env, async (sql) => {
          const rows = await sql<{ summary: unknown }[]>`
            select ${sql(fnName)}(p_dry_run => ${dryRun}) as summary`
          return rows[0]?.summary ?? {}
        }),
      )
    const countOf = (label: string, fn: (sql: TransactionSql) => Promise<number>) =>
      dryRun ? Promise.resolve(0) : step(label, 0, () => withService(c.env, fn))

    const work = async () => {
      const summary = await summaryOf('reminders', 'run_reminder_cron')
      const followUpSummary = (await summaryOf('crm_follow_ups', 'run_crm_followup_cron')) as { quotes?: { expired?: number } }
      const workReminders = await summaryOf('work_submission_reminders', 'run_work_submission_reminder_cron')
      // Editors hear about their deliverables the day before, on the day,
      // and once when late.
      const deliverablesDue = await summaryOf('deliverable_reminders', 'run_deliverable_due_cron')
      // Crew hear about tomorrow's shoot the evening before.
      const shootsTomorrow = await summaryOf('shoot_reminders', 'run_shoot_reminder_cron')
      // Crew still holding cards, and the managers' daily data digest.
      const dataReminders = await summaryOf('data_reminders', 'run_data_reminder_cron')
      // Whoever is on a deliverable or task hears when to start it.
      const startReminders = await summaryOf('start_reminders', 'run_start_reminder_cron')
      // Clients with money due hear by email (3 days before, on the day, 3
      // and 10 days after), where the studio has switched it on.
      const clientPayments = await summaryOf('client_payment_reminders', 'run_client_payment_due_cron')
      // Owners and admins hear about each overdue invoice once, from 10 am.
      const invoicesOverdue = await summaryOf('invoice_overdue', 'run_invoice_overdue_cron')
      // Anyone with gaps in their profile hears what is missing, every day.
      const profileReminders = await summaryOf('profile_reminders', 'run_profile_reminder_cron')
      // A studio with no Facebook page connected hears six times (0341), only where Connect can work.
      const facebookConnect = metaConnectUrl(c.env) && secretBoxReady(c.env) ? await summaryOf('facebook_connect', 'run_facebook_connect_cron') : {}
      // Rotation writes a refresh_tokens row every 30 minutes per active
      // user, so the table needs a sweep or it grows forever.
      const purged = await countOf(
        'purge_refresh_tokens',
        async (sql) => (await sql<{ n: number }[]>`select purge_expired_refresh_tokens() as n`)[0]?.n ?? 0,
      )
      // The assistant's log is kept six months: long enough to see whether a
      // prompt change helped, short enough that we are not holding studios'
      // questions for years. 0247 granted the delete and nothing used it.
      const assistantLog = await countOf(
        'prune_assistant_log',
        async (sql) =>
          (
            await sql<{ n: number }[]>`
              with gone as (delete from assistant_log where created_at < now() - interval '180 days' returning 1)
              select count(*)::int as n from gone`
          )[0]?.n ?? 0,
      )
      // Old usage events (0314 adds prune_usage_events()). Until that
      // migration has run the function does not exist, and this does nothing.
      const usageEvents = dryRun
        ? null
        : await step<unknown>('prune_usage_events', null, () =>
            withService(c.env, async (sql) => {
              const [has] = await sql<{ ok: boolean }[]>`
                select exists (select 1 from pg_proc where proname = 'prune_usage_events') as ok`
              if (!has?.ok) return 'not installed'
              const rows = await sql`select prune_usage_events() as n`
              return (rows[0] as { n?: unknown } | undefined)?.n ?? null
            }).catch((err: unknown) => {
              // Undefined function (42883): there, but not callable without
              // arguments, or dropped between the check and the call.
              if (describeError(err).code === '42883') return 'not installed'
              throw err
            }),
          )
      // Facebook page tokens for pages nobody connected are dropped after half an hour.
      const idleTokens = await countOf('prune_idle_page_tokens', (sql) => pruneIdlePageTokens(sql))
      // Workflows queue template sends; only the API can deliver them. Each
      // message is claimed and recorded in transactions of its own.
      const outbox = dryRun
        ? { claimed: 0, sent: 0, manual: 0, failed: 0 }
        : await step('crm_outbox', { claimed: 0, sent: 0, manual: 0, failed: 0 }, () => drainOutbox(c.env))
      // The quote sweep runs inside run_crm_followup_cron now, so its count
      // comes out of that summary. Calling it again here would expire a
      // second batch outside the dry run and double-report the first.
      // No email goes out by itself (owner, 26 Oct): the setup nudges, the
      // morning and Monday emails, "your plan is ending" and the hourly
      // alert copies are not even worked out. See MANUAL_MAIL_KINDS.
      const mailOff = automaticEmailOff(c.env)
      const none = { due: 0, sent: 0 }
      const onboarding = mailOff ? none : await step('onboarding_emails', none, () => runOnboardingNudges(c.env, dryRun))
      const morning = mailOff ? none : await step('morning_emails', none, () => runMorningEmails(c.env, dryRun))
      const weekly = mailOff ? none : await step('weekly_emails', none, () => runWeeklyEmails(c.env, dryRun))
      const accessEmails = mailOff ? none : await step('access_emails', none, () => runAccessEmails(c.env, dryRun))
      const noAlerts = { due: 0, people: 0, sent: 0 }
      const alertEmails = mailOff ? noAlerts : await step('alert_emails', noAlerts, () => runAlertEmails(c.env, dryRun))
      // The IPC Diamond member list, copied from the owner's sheet (0262),
      // every 12 hours rather than every run (owner, 21 Oct).
      const diamondSheet = dryRun ? null : await syncDiamondSheet(c.env, { onlyIfDue: true }).catch(() => null)
      const expiredQuotes = followUpSummary.quotes?.expired ?? 0
      return {
        result: {
          summary,
          crm_follow_ups: followUpSummary,
          work_submission_reminders: workReminders,
          deliverable_reminders: deliverablesDue,
          shoot_reminders: shootsTomorrow,
          data_reminders: dataReminders,
          start_reminders: startReminders,
          client_payment_reminders: clientPayments,
          profile_reminders: profileReminders,
          facebook_connect: facebookConnect,
          onboarding_emails: onboarding,
          invoice_overdue: invoicesOverdue,
          morning_emails: morning,
          weekly_emails: weekly,
          access_emails: accessEmails,
          alert_emails: alertEmails,
          diamond_sheet: diamondSheet,
          crm_outbox: outbox,
          crm_expired_quotes: expiredQuotes,
          purged_refresh_tokens: purged,
          removed_idle_page_tokens: idleTokens,
          pruned_assistant_log: assistantLog,
        },
        usageEvents,
      }
    }

    const { result, sequenceSends } = await run(async () => {
      const out = await work()
      // After the sweep has committed, so a sequence email written this tick
      // goes this tick. Each send commits on its own (never twice). It runs
      // even when another job failed: they do not depend on each other.
      const sends = await runSequenceSends(c.env, dryRun).catch((err: unknown) => {
        log.error({ err: String(err) }, 'sequence sends failed')
        return { claimed: 0, sent: 0, failed: 0 }
      })
      log.info(
        { path: c.req.path, dryRun, ...out.result, pruned_usage_events: out.usageEvents, sequenceSends: sends, failedSteps },
        failedSteps.length > 0 ? 'cron reminders ran with failures' : 'cron reminders ran',
      )
      // Every job ran; if any failed, the check-in must say error (throwing
      // inside withMonitor is what does that), after the ones that worked
      // have committed and been logged.
      if (failedSteps.length > 0 && !dryRun) throw new Error(`cron.reminders: ${failedSteps.join(', ')} failed`)
      return { ...out, sequenceSends: sends }
    })
    if (failedSteps.length > 0) fail(400, `These jobs could not run: ${failedSteps.join(', ')}.`)
    return c.json(cronRunResult.parse({ ok: true, ...result, sequence_sends: sequenceSends }))
  })

  /**
   * The nightly attendance sweep: every active member with no row for today
   * gets an `absent` one, in their own company's timezone.
   *
   * Its own endpoint, not part of the hourly job above, because it has to run
   * ONCE and after the working day. Marking everyone absent at 1am and
   * letting check-in flip them back would make any absence figure read
   * mid-day a lie. Schedule it the way the old app did: 30 18 * * * UTC,
   * which is midnight in Asia/Kolkata.
   *
   * Idempotent: `on conflict do nothing`, so a retried or doubled run writes
   * nothing the first one did not.
   */
  .post('/attendance', async (c) => {
    const provided = c.req.header('x-cron-secret') ?? ''
    const expected = c.env.CRON_SECRET ?? ''
    if (!expected || !timingSafeEqual(provided, expected)) fail(401, 'Unauthorized.')

    const dryRun = c.req.query('dry') === '1'
    // Once a day, after the working day ends: 18:30 UTC is midnight in
    // Asia/Kolkata. The caller polls and fires on the first tick past that, so
    // it can land a few minutes late — hence the margin.
    const run = <T>(fn: () => T): T =>
      dryRun
        ? fn()
        : Sentry.withMonitor('attendance-absent-sweep', fn, {
            schedule: { type: 'crontab', value: '30 18 * * *' },
            checkinMargin: 60,
            maxRuntime: 15,
            timezone: 'Etc/UTC',
          })

    const marked = await run(() => attempt(c, 'cron.attendance', () =>
      withService(c.env, async (sql) => {
        if (dryRun) {
          // What it WOULD write, counted the same way the function selects it.
          const rows = await sql<{ n: number }[]>`
            select count(*)::int as n
              from companies c
              join users u on u.company_id = c.id and u.deleted_at is null and u.status = 'active'
              left join company_location cl on cl.company_id = c.id
             where not exists (
               select 1 from attendance a
                where a.company_id = c.id and a.user_id = u.user_id
                  and a.a_date = (now() at time zone coalesce(cl.timezone, 'Asia/Kolkata'))::date
             )`
          return rows[0]?.n ?? 0
        }
        // Shifts nobody closed first (0206), then the days nobody came, then
        // selfies past their 60 days (0224).
        await sql`select auto_checkout_sweep()`
        const rows = await sql<{ n: number }[]>`select mark_absent_backstop() as n`
        await sql`select purge_attendance_selfies(60)`
        return rows[0]?.n ?? 0
      }),
    ))
    if (marked === null) {
      if (!dryRun) throw new Error('cron.attendance failed')
      fail(400, 'The job could not run.')
    }
    log.info({ path: c.req.path, dryRun, marked_absent: marked }, 'cron attendance ran')
    return c.json(attendanceSweepResult.parse({ ok: true, marked_absent: marked }))
  })

  /**
   * The messaging worker: sends what enqueue_message() queued (WhatsApp
   * templates via the Cloud API, emails via Resend) and refunds whatever
   * fails. Every five minutes from the `cron-messages` ticker, so a start
   * reminder or a leave decision reaches the phone soon after it is written.
   *
   * Without WhatsApp / Resend credentials each row fails with "… not
   * configured" and is refunded; the run itself still succeeds. ?dry=1 only
   * counts what is waiting.
   */
  .post('/messages', async (c) => {
    const provided = c.req.header('x-cron-secret') ?? ''
    const expected = c.env.CRON_SECRET ?? ''
    if (!expected || !timingSafeEqual(provided, expected)) fail(401, 'Unauthorized.')

    const dryRun = c.req.query('dry') === '1'
    if (dryRun) {
      const waiting = await attempt(c, 'cron.messages.dry', () =>
        withService(c.env, async (sql) => (await sql<{ n: number }[]>`
          select count(*)::int as n from message_outbox where status = 'queued'`)[0]?.n ?? 0),
      )
      if (waiting === null) fail(400, 'The job could not run.')
      return c.json(messagesCronResult.parse({ ok: true, claimed: waiting, sent: 0, failed: 0 }))
    }
    const result = await Sentry.withMonitor(
      'messages-cron',
      () => attempt(c, 'cron.messages', () => drainMessages(c.env)),
      { schedule: { type: 'interval', value: 5, unit: 'minute' }, checkinMargin: 10, maxRuntime: 10, timezone: 'Etc/UTC' },
    )
    if (!result) throw new Error('cron.messages failed')
    // The attendance nudges ride the same five-minute tick (0224): "You
    // haven't checked in yet", "Don't forget to check out", the owner's "3 not
    // in yet". Once a day each; a failure here never fails the sending.
    const nudged = await attempt(c, 'cron.attendance_reminders', () =>
      withService(c.env, async (sql) => (await sql<{ r: unknown }[]>`select run_attendance_reminders() as r`)[0]?.r ?? null),
    )
    // A follow-up rings its owner's bell in the 15 minutes before it is due
    // (0282), on the same tick so it is never an hour late.
    const followUps = await attempt(c, 'cron.crm_follow_up_soon', () =>
      withService(c.env, async (sql) => (await sql<{ n: number }[]>`select crm_follow_up_soon() as n`)[0]?.n ?? 0),
    )
    // Daily tasks (0305): today's copies for everyone (once each, so the tick
    // can run often), then a bell for any copy past its time and not done.
    const dailyTasks = await attempt(c, 'cron.daily_tasks', () =>
      withService(c.env, async (sql) => {
        const made = (await sql<{ n: number }[]>`select generate_routine_tasks() as n`)[0]?.n ?? 0
        const reminded = (await sql<{ n: number }[]>`select routine_tasks_remind() as n`)[0]?.n ?? 0
        return { made, reminded }
      }),
    )
    // A plan given "after the current plan" (0315) starts once the current
    // one ends: the studio keeps its plan's limits until then.
    const plansStarted = await attempt(c, 'cron.pending_plans', () =>
      withService(c.env, async (sql) => (await sql<{ n: number }[]>`select apply_pending_plans() as n`)[0]?.n ?? 0),
    )
    // Support call alerts (0280) ride the same tick: retries, reminders an hour
    // before, and the group's morning list. A failure here never fails the rest.
    const supportCalls = await attempt(c, 'cron.support_calls', async () => {
      // New, moved and removed entries on the support calls calendar (0283).
      const calendar = await syncSupportCalendar(c.env)
      const summary = await queueDailySummary(c.env)
      // The ticket assistant (0300): a brief before each call, a nudge after it.
      const tickets = await runTicketAssistant(c.env).catch((err: unknown) => ({ error: String(err instanceof Error ? err.message : err) }))
      // 0301: tickets the studio's own data shows done, and Monday's summary.
      const selfClosed = await autoCloseTickets(c.env).catch(() => 0)
      const weekly = await queueWeeklySummary(c.env).catch(() => false)
      // 0304: WhatsApp chats left unanswered, and quiet ones closed.
      const chats = await sweepSupportChats(c.env).catch((err: unknown) => ({ error: String(err instanceof Error ? err.message : err) }))
      // 0319: the owner's Google Sheet of sales, access and support calls.
      const sheet = await drainSheet(c.env).catch((err: unknown) => ({ error: String(err instanceof Error ? err.message : err) }))
      // 0328: phone pushes the API missed hearing (a restart), sent here instead.
      const push = await drainPush(c.env).catch((err: unknown) => ({ error: String(err instanceof Error ? err.message : err) }))
      return { calendar, summary, tickets, selfClosed, weekly, chats, sheet, push, ...(await drainSupportCalls(c.env)) }
    })
    // The Success Tracker's reminders that go by themselves (0349) are lined up
    // here, last, and sent one at a time by the five-second sender. A failure
    // here never fails the rest.
    const studentReminders = await attempt(c, 'cron.student_reminders', () => queueDueReminders(c.env, Date.now()))
    log.info({ path: c.req.path, ...result, attendance_reminders: nudged, follow_ups_soon: followUps, daily_tasks: dailyTasks, plans_started: plansStarted, support_calls: supportCalls, student_reminders: studentReminders }, 'cron messages ran')
    return c.json(messagesCronResult.parse({ ok: true, ...result }))
  })

  /**
   * The Success Tracker (0324), hourly: each active batch's paid list from its
   * Google Sheet, every live mission Zoom has a report for (30+ minutes after
   * it ended) that is not synced yet, and old student sign-ins cleared.
   */
  .post('/success', async (c) => {
    const provided = c.req.header('x-cron-secret') ?? ''
    const expected = c.env.CRON_SECRET ?? ''
    if (!expected || !timingSafeEqual(provided, expected)) fail(401, 'Unauthorized.')
    // Its own check-in (0344): attendance, certificates and the file clean-up all hang on this tick, and
    // before this a tick that stopped coming was noticed by nobody. A dry poke (?dry=1) does not count.
    const dryRun = c.req.query('dry') === '1'
    const work = async () => {
      const result = await attempt(c, 'cron.success', () => runSuccessSync(c.env))
      if (!result) throw new Error('cron.success failed')
      return result
    }
    const result = dryRun
      ? await work()
      : await Sentry.withMonitor('success-tracker-cron', work, {
          schedule: { type: 'interval', value: 1, unit: 'hour' },
          checkinMargin: 20,
          maxRuntime: 15,
          timezone: 'Etc/UTC',
        })
    log.info({ path: c.req.path, ...result }, 'cron success ran')
    return c.json({ ok: true, ...result })
  })

  .get('/runs', requireAuth, async (c) => {
    const limitRaw = Number(c.req.query('limit') ?? 50)
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 200) : 50
    const auth = c.get('auth')
    if (!auth.isOwner && !auth.isPlatformAdmin) fail(403, 'You do not have access to this action.')
    const rows = await attempt(c, 'cron.runs', () =>
      withUser(
        c.env,
        auth.userId,
        (sql) => sql`
          select id, job_name, started_at, finished_at, dry_run, summary
          from cron_runs order by started_at desc limit ${limit}`,
      ),
    )
    if (!rows) fail(400, 'We could not load the job history.')
    return c.json(cronRun.array().parse(rows))
  })
