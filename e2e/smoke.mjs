/**
 * The browser smoke test (CI job `browser`): a real Chromium against the
 * built app and a real API on a real Postgres. It catches what unit tests
 * and the API checks cannot -- a page that crashes on load, a lazy chunk
 * that fails to import, a screen that throws on the data a new studio has.
 *
 * It signs a fresh studio up, signs in through the login page, opens every
 * page in the menu and fails on a page error, a route error boundary, or a
 * page with no heading. It opens the Success Tracker's public pages and taps
 * "Use another number" on the student's sign-in. Then it adds a client through
 * the form, and checks the plan page's Talk to us buttons, and the number
 * check on a Diamond price.
 *
 *   WEB=http://localhost:4173 API=http://localhost:8787 PLAYWRIGHT=<path to playwright/index.mjs> node e2e/smoke.mjs
 */
const WEB = process.env.WEB ?? 'http://localhost:4173'
const API = process.env.API ?? 'http://localhost:8787'
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright')

const PAGES = [
  ['/dashboard', 'Home'],
  ['/follow-ups', 'Leads'],
  ['/follow-ups/board', 'Follow-ups'],
  ['/my-leads', 'My leads'],
  ['/clients', 'Clients'],
  ['/projects', 'Projects'],
  ['/team-allocation', 'Shoots'],
  ['/production-board', 'Post-Production'],
  ['/tasks', 'Tasks'],
  ['/data-management', 'Data & Backup'],
  ['/billing/payments', 'Money'],
  ['/employees', 'Team'],
  ['/reports', 'Reports'],
  ['/ai', 'AI'],
  ['/ai/designer', 'Quotation Designer'],
  ['/ai/sequences', 'Follow-up sequence maker'],
  ['/ai/captions', 'Social media captions'],
  ['/ai/ad-scripts', 'Ad scripts'],
  // A new studio has no batch yet: the page opens on its first-batch screen.
  ['/ai/success', 'Success Tracker'],
  ['/ai/brain', 'Studio brain'],
  ['/settings/ai', 'AI settings'],
  ['/galleries', 'Photo sharing'],
  ['/ai/referrals', 'Referral cards'],
  ['/settings/subscription', 'Plan & billing'],
  ['/settings/company', 'Settings'],
  ['/profile', 'My profile'],
]

let failed = 0
const ok = (name) => console.log(`PASS  ${name}`)
const bad = (name, why) => {
  failed += 1
  console.log(`FAIL  ${name}: ${why}`)
}

async function api(path, body, token) {
  const r = await fetch(`${API}${path}`, {
    method: body ? 'POST' : 'GET',
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  })
  return { status: r.status, json: await r.json().catch(() => null) }
}

const n = Math.random().toString(36).slice(2, 8)
const email = `smoke-${n}@example.com`
const password = 'Smoke-pass-1234'
const reg = await api('/auth/register', { company_name: `Smoke Studio ${n}`, admin_name: 'Smoke Owner', email, phone: `98${String(Math.floor(Math.random() * 1e8)).padStart(8, '0')}`, password })
const token = reg.json?.session?.access_token
if (!token) {
  console.log('FAIL  sign-up', reg.status, JSON.stringify(reg.json))
  process.exit(1)
}
await fetch(`${API}/settings/company/setup`, { method: 'PATCH', headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: JSON.stringify({ action: 'skip' }) })

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {})
const page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage()
const errors = []
page.on('pageerror', (e) => errors.push(e.message))

try {
  await page.goto(`${WEB}/login`)
  await page.locator('input[type=email]').fill(email)
  await page.locator('input[type=password]').fill(password)
  await page.getByRole('button', { name: /sign in/i }).click()
  await page.waitForURL((u) => !u.pathname.startsWith('/login'), { timeout: 30_000 })
  ok('signs in through the login page')

  for (const [path, name] of PAGES) {
    const before = errors.length
    await page.goto(`${WEB}${path}`)
    try {
      await page.locator('main h1').first().waitFor({ timeout: 20_000 })
      await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined)
      const broken = await page.getByText(/Couldn.t show/).count()
      if (broken > 0) bad(`${name} (${path})`, 'the page showed its error box')
      else if (errors.length > before) bad(`${name} (${path})`, errors.slice(before).join(' | '))
      else ok(`${name} opens (${path})`)
    } catch (e) {
      bad(`${name} (${path})`, `no heading: ${e.message.split('\n')[0]}`)
    }
  }

  // The Success Tracker's public pages (no studio sign-in): the student's sign-in, and the page that checks
  // a certificate, with a code nobody has. They have no menu and no <main> of the app's shell: any h1 will do.
  for (const [path, name] of [
    ['/success', 'the student sign-in'],
    ['/c/ZZZZZZZZZZ', 'the certificate check, unknown code'],
  ]) {
    const before = errors.length
    await page.goto(`${WEB}${path}`)
    try {
      await page.locator('h1').first().waitFor({ timeout: 20_000 })
      await page.waitForLoadState('networkidle', { timeout: 15_000 }).catch(() => undefined)
      if (errors.length > before) bad(`${name} (${path})`, errors.slice(before).join(' | '))
      else ok(`${name} opens (${path})`)
    } catch (e) {
      bad(`${name} (${path})`, `no heading: ${e.message.split('\n')[0]}`)
    }
  }

  // The student's sign-in, one tap: "Use another number" on the name step goes back to an empty number box
  // and sends nothing. The steps are forms in the same place on the page; when one was turned into the next
  // in place, the button under the finger became the number form's Continue and the tap sent the same number
  // again. No unit test can press a button (the suite has no DOM), so the tap is made here. The sign-in is
  // answered in the browser, as the server answers a number no batch knows, so no batch or student is needed.
  {
    const SIGN_IN = '**/public/success/sign-in'
    const name = 'the student sign-in, Use another number'
    const before = errors.length
    let sent = 0
    await page.route(SIGN_IN, async (route) => {
      const request = route.request()
      if (request.method() !== 'POST') return route.fallback()
      sent += 1
      await route.fulfill({
        status: 200,
        headers: {
          'content-type': 'application/json',
          // The app and the API are two addresses: without these the browser hides the answer, and the app tries once more.
          'access-control-allow-origin': (await request.headerValue('origin')) ?? '*',
          'access-control-allow-credentials': 'true',
        },
        body: JSON.stringify({
          status: 'name',
          batch_id: '7b1d2c3e-4f50-4a6b-8c7d-9e0f1a2b3c4d',
          batch_name: 'Batch 7',
          program_name: 'Wedding Photography Mastery',
          unknown: true,
          by_link: false,
        }),
      })
    })
    try {
      await page.goto(`${WEB}/success`)
      await page.locator('#st-phone').fill('9876543210')
      await page.getByRole('button', { name: 'Continue', exact: true }).click()
      await page.getByRole('heading', { name: 'What is your name?' }).waitFor({ timeout: 20_000 })
      await page.getByRole('button', { name: 'Use another number', exact: true }).click()
      // A second sign-in, had the tap made one, has left and been answered by now.
      await page.waitForTimeout(1_000)
      const heading = (await page.locator('h1').first().innerText()).trim()
      const box = await page
        .locator('#st-phone')
        .inputValue({ timeout: 2_000 })
        .catch(() => null)
      if (sent !== 1) bad(name, `the tap sent the number again: ${sent} sign-in requests, expected 1`)
      else if (heading !== 'Your mobile number') bad(name, `still on "${heading}", expected "Your mobile number"`)
      else if (box !== '') bad(name, box === null ? 'the number box is not there' : `the number box still holds "${box}"`)
      else if (errors.length > before) bad(name, errors.slice(before).join(' | '))
      else ok('Use another number goes back to an empty number box and sends nothing')
    } catch (e) {
      bad(name, e.message.split('\n')[0])
    } finally {
      await page.unroute(SIGN_IN)
    }
  }

  // A new client through the form, the way a studio adds its first one.
  await page.goto(`${WEB}/clients`)
  await page.getByRole('button', { name: /new client|add client/i }).first().click()
  const dialog = page.getByRole('dialog')
  await dialog.getByPlaceholder('e.g. Priya Sharma').fill('Priya Mehta')
  await dialog.getByPlaceholder('98765 43210').fill('9876501234')
  await dialog.getByRole('button', { name: /save client|save/i }).first().click()
  await page.getByText('Priya Mehta').first().waitFor({ timeout: 15_000 })
  ok('adds a client through the form')

  await page.goto(`${WEB}/settings/subscription`)
  await page.getByRole('button', { name: /Talk to us on WhatsApp/ }).first().waitFor({ timeout: 20_000 }).catch(() => undefined)
  const talk = await page.getByRole('button', { name: /Talk to us on WhatsApp/ }).count()
  if (talk >= 6) ok('the plan page offers Talk to us on every regular and IPC Diamond plan')
  else bad('plan page', `expected 6 plan buttons (3 regular, 3 Diamond), saw ${talk}`)
  // A member price goes to WhatsApp only after the number checks: the button asks first.
  await page.locator('#diamond-prices').getByRole('button', { name: /Talk to us on WhatsApp/ }).first().click()
  const gate = await page
    .getByRole('dialog')
    .getByText('Only for IPC Diamond members')
    .waitFor({ timeout: 10_000 })
    .then(() => true)
    .catch(() => false)
  if (gate) ok('a Diamond price asks for the IPC number before WhatsApp')
  else bad('plan page', 'the Diamond button did not ask for the number')
} catch (e) {
  bad('smoke', e.message.split('\n')[0])
} finally {
  await browser.close()
}

console.log(`\n${failed ? 'FAILED' : 'OK'}: ${failed} failed`)
process.exit(failed ? 1 : 0)
