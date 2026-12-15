import { describe, expect, test } from 'vitest'

import {
  computeWorkDays,
  dayPlanError,
  needsDayPlan,
  syncDayPlanRows,
} from './offsite-work-days'

const none = new Set<string>()
const slot = (details = 'ວຽກ') => [{ time: '08:00 - 16:00', details }]

describe('needsDayPlan', () => {
  test('one day on a Saturday: no plan (worked automatically)', () => {
    expect(needsDayPlan('workOutside', '2026-12-19', '2026-12-19', none)).toBe(false)
  })
  test('several weekdays only: no plan', () => {
    expect(needsDayPlan('workOutside', '2026-12-14', '2026-12-18', none)).toBe(false)
  })
  test('range with a weekend: plan, for every type but overtime', () => {
    expect(needsDayPlan('workOutside', '2026-12-17', '2026-12-22', none)).toBe(true)
    expect(needsDayPlan('training', '2026-12-17', '2026-12-22', none)).toBe(true)
    expect(needsDayPlan('overtime', '2026-12-17', '2026-12-22', none)).toBe(false)
  })
  test('a weekday holiday counts as a rest day', () => {
    expect(needsDayPlan('audit', '2026-12-01', '2026-12-03', new Set(['2026-12-02']))).toBe(true)
  })
})

describe('example 1: Thu–Tue, Sat/Sun not worked', () => {
  const rows = syncDayPlanRows([], '2026-12-17', '2026-12-22', none).map((r) => ({
    ...r,
    timeline: slot(),
    ...(r.dateIso === '2026-12-19' || r.dateIso === '2026-12-20' ? { noMealAllowance: true } : {}),
  }))
  const wd = computeWorkDays({ startDate: '2026-12-17', endDate: '2026-12-22', dayPlan: true, scheduleDetails: rows, holidayDateKeys: none })
  test('4 work days, weekend left out', () => {
    expect(wd.workDates).toEqual(['2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22'])
    expect(wd.workingDays).toBe(4)
    expect(dayPlanError(rows, wd)).toBeNull()
  })
})

describe('example 2: Sun–Fri, Sunday worked', () => {
  const rows = syncDayPlanRows([], '2026-12-20', '2026-12-25', none).map((r) => ({ ...r, timeline: slot() }))
  const wd = computeWorkDays({ startDate: '2026-12-20', endDate: '2026-12-25', dayPlan: true, scheduleDetails: rows, holidayDateKeys: none })
  test('6 work days including Sunday', () => {
    expect(wd.workingDays).toBe(6)
    expect(wd.workDates[0]).toBe('2026-12-20')
  })
})

test('a weekday row cannot be excluded even if flagged', () => {
  const rows = [{ date: 'x', dateIso: '2026-12-21', timeline: slot(), noMealAllowance: true }]
  const wd = computeWorkDays({ startDate: '2026-12-20', endDate: '2026-12-21', dayPlan: true, scheduleDetails: rows, holidayDateKeys: none })
  expect(wd.workDates).toEqual(['2026-12-20', '2026-12-21'])
})

test('no plan: every day counts and flags are ignored', () => {
  const rows = [{ date: 'x', dateIso: '2026-12-19', timeline: slot(), noMealAllowance: true }]
  const wd = computeWorkDays({ startDate: '2026-12-19', endDate: '2026-12-19', dayPlan: false, scheduleDetails: rows, holidayDateKeys: none })
  expect(wd.workDates).toEqual(['2026-12-19'])
})

test('dayPlanError: worked day without details, and nothing worked', () => {
  const rows = syncDayPlanRows([], '2026-12-19', '2026-12-20', none)
  const wd = computeWorkDays({ startDate: '2026-12-19', endDate: '2026-12-20', dayPlan: true, scheduleDetails: rows, holidayDateKeys: none })
  expect(dayPlanError(rows, wd)).toMatch('ກະລຸນາລະບຸລາຍລະອຽດ')
  const off = rows.map((r) => ({ ...r, noMealAllowance: true }))
  const wdOff = computeWorkDays({ startDate: '2026-12-19', endDate: '2026-12-20', dayPlan: true, scheduleDetails: off, holidayDateKeys: none })
  expect(dayPlanError(off, wdOff)).toMatch('ຢ່າງໜ້ອຍ 1 ມື້')
})

test('syncDayPlanRows keeps typed rows by date and is stable', () => {
  const typed = [{ date: 'ວັນເສົາ 19/12/2026', timeline: slot('ປະຊຸມ') }]
  const rows = syncDayPlanRows(typed, '2026-12-18', '2026-12-20', none)
  expect(rows.map((r) => r.dateIso)).toEqual(['2026-12-18', '2026-12-19', '2026-12-20'])
  expect(rows[1].timeline[0].details).toBe('ປະຊຸມ')
  expect(syncDayPlanRows(rows, '2026-12-18', '2026-12-20', none)).toBe(rows)
})
