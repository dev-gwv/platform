import { Tutorial, sleep } from './lib.mjs'
import { withSpot, frozen } from './helpers.mjs'
// Needs the tracker's demo batch: env TUT_EMAIL, TUT_PASSWORD (its studio's owner).
const t = new Tutorial('success-check', { title: 'Check their work', subtitle: 'Look, then pass', steps: 3 })
const p = await t.open({ email: process.env.TUT_EMAIL, password: process.env.TUT_PASSWORD })
const h = withSpot(t)
const dlg = p.getByRole('dialog').last()
await t.goto('/ai/success'); await p.getByRole('tab', { name: 'This week' }).waitFor({ timeout: 20000 }); await sleep(1200)
await t.start(); await t.titleCard()
const tab = p.getByRole('tab', { name: /To check/ })
await t.step('To check: how many wait', tab, { hold: 200 }); await h.click(tab); await h.unspot(); await sleep(1200)
await t.step('See what they sent', p.locator('main img[src^="blob:"]').first(), { hold: 1000 })
const pass = p.getByRole('button', { name: /^Pass/ }).first()
await t.step('Good work? Press Pass', pass, { hold: 200 }); await h.click(pass); await h.unspot(); await sleep(1500)
await t.endCard('Checked in seconds')
await t.stop(); frozen(t); t.build()
