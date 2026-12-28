// The student app's videos (upright, a phone's screen). Needs the demo batches of
// a local database: env ST_JOIN (a batch's join code) and ST_PHONE (a student in it).
import { Tutorial, WEB, sleep } from './lib.mjs'
import { withSpot, frozen } from './helpers.mjs'
export async function student(slug, meta, { join = process.env.ST_JOIN, phone = process.env.ST_PHONE } = {}) {
  const t = new Tutorial(slug, { ...meta, phone: true })
  const p = await t.open({}, { signIn: false })
  await p.goto(`${WEB}/success?j=${join}`)
  await p.locator('input').first().fill(phone)
  await p.getByRole('button', { name: 'Continue' }).click()
  await p.waitForURL(/success\/app/, { timeout: 20000 })
  await sleep(1500)
  // The once-only "You graduated!" screen is not what these teach.
  const later = p.getByRole('button', { name: /^(Later|Close)$/ })
  if (await later.count()) await later.first().click().catch(() => {})
  const h = withSpot(t)
  return { t, p, h, done: async (line) => { await t.endCard(line); await t.stop(); frozen(t); t.build({ poster: 0.3 }) } }
}
