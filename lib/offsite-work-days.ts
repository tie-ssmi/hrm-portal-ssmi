// Which days of an offsite request are worked. Pure — no React, no Firestore.
//
// Rules (HR decision 2026-12-14), for every form type except overtime, which
// has its own attendanceOT flow:
// - A rest day is a Saturday, a Sunday or an official holiday of the
//   requester's branch.
// - One-day request: the day is worked, rest day or not. No checkbox.
// - Several days with no rest day in the range: every day is worked. The
//   schedule keeps its usual rule (optional for GENERAL).
// - Several days with at least one rest day ("day plan"): the schedule lists
//   every day of the range. Each rest day has a "ບໍ່ໄລ່ອັດຕາກິນ" checkbox:
//   checked = not worked (no meal allowance, not counted, no check-in/out).
//   Every worked day needs its details filled in.
//
// The doc stores the result as workDates (check-in is allowed only on these
// days) and workingDays (the days counted as offsite and for meal allowance).
// Docs saved before this have neither; readers fall back to the date range.

import { addDays, format, isWeekend, parseISO } from 'date-fns'

import type { FormType, ScheduleDay } from '@/types/workOutside'

const LAO_WEEKDAYS = ['ວັນອາທິດ', 'ວັນຈັນ', 'ວັນອັງຄານ', 'ວັນພຸດ', 'ວັນພະຫັດ', 'ວັນສຸກ', 'ວັນເສົາ']

// The label the schedule shows for a day, e.g. "ວັນເສົາ 19/12/2026".
export function formatScheduleDate(d: Date): string {
  return `${LAO_WEEKDAYS[d.getDay()]} ${format(d, 'dd/MM/yyyy')}`
}

// "YYYY-MM-DD" for every day from start to end, both included.
export function eachDateIso(startDate: string, endDate: string): string[] {
  if (!startDate || !endDate || endDate < startDate) return []
  const out: string[] = []
  const end = parseISO(endDate)
  // A request longer than a year is a bad doc — stop instead of looping on.
  for (let d = parseISO(startDate), i = 0; d <= end && i < 366; d = addDays(d, 1), i++) {
    out.push(format(d, 'yyyy-MM-dd'))
  }
  return out
}

export function isRestDay(dateIso: string, holidayDateKeys: ReadonlySet<string>): boolean {
  return isWeekend(parseISO(dateIso)) || holidayDateKeys.has(dateIso)
}

export function usesWorkDays(formType: FormType | null | undefined): boolean {
  return formType !== 'overtime'
}

// True when the schedule must list every day with a checkbox on rest days.
export function needsDayPlan(
  formType: FormType | null | undefined,
  startDate: string,
  endDate: string,
  holidayDateKeys: ReadonlySet<string>,
): boolean {
  if (!usesWorkDays(formType) || !startDate || !endDate || endDate <= startDate) return false
  return eachDateIso(startDate, endDate).some((iso) => isRestDay(iso, holidayDateKeys))
}

// Older rows carry only a typed label ("ວັນເສົາ 19/12/2026"); read the date
// out of it so their content is kept when the day plan takes over.
function rowDateIso(row: ScheduleDay): string | null {
  if (row.dateIso) return row.dateIso
  const m = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(row.date ?? '')
  if (!m) return null
  return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`
}

// One row per day of the range, in order. A row the user already had for a
// day keeps its timeline and checkbox; a new day starts with one empty slot.
// Several old rows for the same day are merged. Rows outside the range are
// dropped. Returns `rows` itself when nothing changes, so a state update can
// bail out.
export function syncDayPlanRows(
  rows: ScheduleDay[],
  startDate: string,
  endDate: string,
  holidayDateKeys: ReadonlySet<string>,
): ScheduleDay[] {
  const byDate = new Map<string, ScheduleDay>()
  for (const row of rows) {
    const iso = rowDateIso(row)
    if (!iso) continue
    const prev = byDate.get(iso)
    byDate.set(iso, prev ? { ...prev, timeline: [...prev.timeline, ...row.timeline] } : row)
  }
  const next = eachDateIso(startDate, endDate).map((iso): ScheduleDay => {
    const kept = byDate.get(iso)
    const rest = isRestDay(iso, holidayDateKeys)
    const row: ScheduleDay = {
      date: formatScheduleDate(parseISO(iso)),
      dateIso: iso,
      timeline: kept?.timeline.length ? kept.timeline : [{ time: '', details: '' }],
    }
    // The checkbox exists only on rest days; a weekday is always worked.
    if (rest && kept?.noMealAllowance) row.noMealAllowance = true
    return row
  })
  const same =
    next.length === rows.length &&
    next.every((row, i) => JSON.stringify(row) === JSON.stringify(rows[i]))
  return same ? rows : next
}

// The schedule to save: the checkbox only means something in a day plan.
export function scheduleForSave(rows: ScheduleDay[], dayPlan: boolean): ScheduleDay[] {
  if (dayPlan) return rows
  return rows.map((row) => {
    if (row.noMealAllowance === undefined) return row
    const { noMealAllowance: _drop, ...rest } = row
    return rest
  })
}

// Days a request counts as offsite (and for meal allowance): workingDays,
// or durationDays on docs saved before it existed and on overtime.
export function offsiteCountedDays(r: {
  workingDays?: number | null
  durationDays?: number | null
}): number {
  return r.workingDays ?? r.durationDays ?? 0
}

export interface WorkDays {
  workDates: string[]
  workingDays: number
}

// The days worked, for any non-overtime request. Outside a day plan every day
// of the range is worked; in one, rest days ticked "ບໍ່ໄລ່ອັດຕາກິນ" are not.
export function computeWorkDays(args: {
  startDate: string
  endDate: string
  dayPlan: boolean
  scheduleDetails: ScheduleDay[]
  holidayDateKeys: ReadonlySet<string>
}): WorkDays {
  const { startDate, endDate, dayPlan, scheduleDetails, holidayDateKeys } = args
  const off = new Set(
    dayPlan
      ? scheduleDetails
          .filter((row) => row.noMealAllowance && row.dateIso && isRestDay(row.dateIso, holidayDateKeys))
          .map((row) => row.dateIso as string)
      : [],
  )
  const workDates = eachDateIso(startDate, endDate).filter((iso) => !off.has(iso))
  return { workDates, workingDays: workDates.length }
}

// Validation of a day plan. Null when fine.
export function dayPlanError(rows: ScheduleDay[], workDays: WorkDays): string | null {
  if (workDays.workingDays === 0) {
    return 'ຕ້ອງມີຢ່າງໜ້ອຍ 1 ມື້ທີ່ເຮັດວຽກ (ບໍ່ຕິດ "ບໍ່ໄລ່ອັດຕາກິນ")'
  }
  const missing = rows.filter(
    (row) => !row.noMealAllowance && !row.timeline.some((t) => t.details.trim()),
  )
  if (missing.length > 0) {
    return `ກະລຸນາລະບຸລາຍລະອຽດວຽກຂອງມື້: ${missing.map((r) => r.date).join(', ')}`
  }
  return null
}
