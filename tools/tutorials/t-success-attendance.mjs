import { Tutorial, sleep } from './lib.mjs'
import { withSpot, frozen } from './helpers.mjs'
// Needs the tracker's demo batch: env TUT_EMAIL, TUT_PASSWORD (its studio's owner).
const t = new Tutorial('success-attendance', { title: 'Take attendance from Zoom', subtitle: 'One file after each class', steps: 4 })
const p = await t.open({ email: process.env.TUT_EMAIL, password: process.env.TUT_PASSWORD })
const h = withSpot(t)
const dlg = p.getByRole('dialog').last()
await t.goto('/ai/success'); await p.getByRole('tab', { name: 'This week' }).waitFor({ timeout: 20000 }); await sleep(1200)
await t.start(); await t.titleCard()
const up = p.getByRole('button', { name: 'Upload Zoom file' }).first()
await t.step('Press Upload Zoom file', up, { hold: 200 }); await t.point(up); await t.layer('ripple')
const [fc] = await Promise.all([p.waitForEvent('filechooser'), up.click()]); await fc.setFiles(process.env.ST_ZOOM); await h.unspot()
const save = dlg.getByRole('button', { name: 'Save attendance' }); await save.waitFor({ timeout: 10000 }); await sleep(500)
await t.step('Students matched by themselves', dlg.getByText(/students matched/).first(), { hold: 900 })
await t.step('Press Save attendance', save, { hold: 200 }); await h.click(save); await h.unspot(); await sleep(1200)
await t.step('A name it does not know? Pick the student', dlg.getByText('Pick the student').first(), { hold: 1000 })
await t.endCard('Everyone gets their points')
await t.stop(); frozen(t); t.build()
