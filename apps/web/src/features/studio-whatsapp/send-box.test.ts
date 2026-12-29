import { afterEach, describe, expect, it, vi } from 'vitest'
import type { MouseEvent } from 'react'
import { fromOwnNumber, sendBox } from './send-box'

const click = () => ({ preventDefault: vi.fn() }) as unknown as MouseEvent & { preventDefault: ReturnType<typeof vi.fn> }
const lead = { kind: 'lead' as const, id: 'l1', name: 'Riya', phone: '98765 43210' }

afterEach(() => {
  sendBox.setDirect(false)
  sendBox.open(null)
})

describe('the WhatsApp button: the send box, or the plain link', () => {
  it('is the plain link until the studio’s own number sends', () => {
    const e = click()
    const otherwise = vi.fn()
    fromOwnNumber(lead, otherwise)(e)
    expect(e.preventDefault).not.toHaveBeenCalled()
    expect(otherwise).toHaveBeenCalledOnce()
    expect(sendBox.get()).toBeNull()
  })

  it('opens the box for someone who may send to that kind of record', () => {
    sendBox.setDirect(true, { lead: true, invoice: false, project: false, terms: false })
    const e = click()
    fromOwnNumber(lead)(e)
    expect(e.preventDefault).toHaveBeenCalledOnce()
    expect(sendBox.get()).toMatchObject({ kind: 'lead', id: 'l1' })
  })

  it('stays the plain link for someone the server would refuse', () => {
    // A photographer on a connected studio: the server refuses a project's client (routes-send.ts, mayMessage).
    sendBox.setDirect(true, { lead: false, invoice: false, project: false, terms: false })
    const e = click()
    fromOwnNumber({ kind: 'project', id: 'p1', name: 'Sharma', phone: '9876543210' })(e)
    expect(e.preventDefault).not.toHaveBeenCalled()
    expect(sendBox.get()).toBeNull()
    expect(sendBox.direct('project')).toBe(false)
    expect(sendBox.direct()).toBe(true)
  })

  it('stays the plain link for a number WhatsApp would not take', () => {
    sendBox.setDirect(true)
    for (const phone of ['12345', '', null]) {
      const e = click()
      fromOwnNumber({ ...lead, phone })(e)
      expect(e.preventDefault).not.toHaveBeenCalled()
    }
    expect(sendBox.get()).toBeNull()
  })
})
