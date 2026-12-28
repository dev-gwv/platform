import { describe, expect, it } from 'vitest'
import { pasteRoster } from './success-roster'

/** The student list as people really export it (28 Dec): each of these read nobody, or lost the names, before. */
const asha = { name: 'Asha Rao', phone: '9876543210', email: 'a@x.in', paid: true }
const read = (t: string) => pasteRoster(t)

describe('a CSV of students, as it comes out of other tools', () => {
  it('an order export: the order number is not the phone, the payment ID is not "paid"', () => {
    const r = read(
      'S.No,Order Number,Product Name,Customer Name,Customer Phone,Customer Email,Payment ID,Amount,Payment Status\n' +
        '1,100234,Mastery,Asha Rao,919876543210,a@x.in,pay_Abc,4999,Success\n2,100235,Mastery,Bina,9876543211,,pay_Abd,4999,Failed',
    )
    expect(r).toEqual({ skipped: 0, students: [asha, { name: 'Bina', phone: '9876543211', email: null, paid: false }] })
  })
  it('"Contact Name" is a name, and a payment date says nothing about paid', () => {
    expect(read('Contact Name,Mobile,Payment Date\nAsha Rao,9876543210,2026-12-01').students).toEqual([{ ...asha, email: null }])
  })
  it('a heading nobody knows: the column that holds the numbers is the phone', () => {
    expect(read('Name,Reach at,Email\nAsha Rao,98765 43210,a@x.in').students).toEqual([asha])
  })
  it('semicolons, tabs, a BOM and Windows line ends', () => {
    expect(read('Name;Phone;Email\r\nAsha Rao;9876543210;a@x.in\r\n').students).toEqual([asha])
    expect(read('Name\tPhone\tEmail\nRao, Asha\t9876543210\ta@x.in').students).toEqual([{ ...asha, name: 'Rao, Asha' }])
    expect(read('\ufeffName,Phone,Email\r\n"Rao, Asha",9876543210,a@x.in\r\n').students).toEqual([{ ...asha, name: 'Rao, Asha' }])
  })
  it('a title above the header, and first and last name apart', () => {
    expect(read('Batch 7 students,,\nName,Phone,Email\nAsha Rao,9876543210,a@x.in')).toEqual({ students: [asha], skipped: 0 })
    expect(read('First Name,Last Name,Phone Number,Email\nAsha,Rao,9876543210,a@x.in').students).toEqual([asha])
  })
  it('no header at all, as before', () => {
    expect(read('Asha Rao, 98765 43210, a@x.in\nBina, 9876543211').students.map((s) => s.name)).toEqual(['Asha Rao', 'Bina'])
    expect(read('just some words\nand more')).toMatchObject({ students: [], skipped: 2 })
  })
})
