// ແບບຟອມ / ແບບສອບຖາມ (forms, ສ້າງຈາກ admin HRM-System-SSMI). rules ບໍ່ໃຫ້ພະນັກງານອ່ານ/ຂຽນ
// forms ໂດຍກົງ — ທຸກຢ່າງຜ່ານ callable listMyForms / getMyForm / submitFormResponse
// (functions/src/index.ts), ເຊິ່ງກວດສິດຕອບຈາກຂໍ້ມູນພະນັກງານປັດຈຸບັນ ແລະ ກວດຄຳຕອບອີກຮອບ.

import { doc, serverTimestamp, setDoc } from 'firebase/firestore'
import { getFunctions, httpsCallable } from 'firebase/functions'
import app, { db } from '@/lib/firebase'

let _fns: ReturnType<typeof getFunctions> | null = null
function fns() {
  if (!_fns) _fns = getFunctions(app, 'asia-southeast1')
  return _fns
}

export type FormQuestionType =
  | 'shortText'
  | 'longText'
  | 'radio'
  | 'checkbox'
  | 'dropdown'
  | 'rating'
  | 'employeeVote'

// ໂຫວດພະນັກງານດີເດັນ — snapshot ລາຍຊື່ຈາກ admin (ກົງກັບ VoteCandidate ໃນ functions/src/forms.ts)
export type VoteCandidate = {
  uid: string
  name: string
  department: string
  jobTitle: string
  photo?: string
}

// goTo: ຕອບຕົວເລືອກນີ້ → ໄປ section ໃດ (ເມື່ອ question.branching)
export type FormOption = { id: string; label: string; goTo?: string }

export type FormQuestion = {
  id: string
  type: FormQuestionType
  title: string
  description?: string
  required: boolean
  options?: FormOption[]
  ratingMax?: number
  // ໄປ section ຕາມຄຳຕອບ (ເລືອກຕອບ/Dropdown)
  branching?: boolean
  // employeeVote ເທົ່ານັ້ນ
  candidates?: VoteCandidate[]
}

export type FormSection = {
  id: string
  title: string
  description?: string
  questions: FormQuestion[]
  // ຫຼັງຈາກ section ນີ້: ບໍ່ຕັ້ງ = section ຖັດໄປ, SUBMIT_TARGET = ສົ່ງຟອມ, ຫຼື id ຂອງ section ທາງໜ້າ
  next?: string
}

// ໂຫວດພະນັກງານດີເດັນ — uid ຜູ້ຖືກໂຫວດ + ເຫດຜົນ (ກົງກັບ VoteAnswer ໃນ functions/src/forms.ts)
export type VoteAnswer = { uid: string; reason: string }
export type FormAnswer = string | string[] | number | VoteAnswer

export const VOTE_REASON_MAX = 1000

// ຄຳຕອບໂຫວດເກົ່າ (uid string) → VoteAnswer ທີ່ບໍ່ມີເຫດຜົນ
export function toVoteAnswer(value: unknown): VoteAnswer | null {
  if (typeof value === 'string') return value ? { uid: value, reason: '' } : null
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const v = value as Record<string, unknown>
  if (typeof v.uid !== 'string') return null
  return { uid: v.uid, reason: typeof v.reason === 'string' ? v.reason : '' }
}
export type FormAnswers = Record<string, FormAnswer>

// Quiz — ສິ່ງທີ່ພະນັກງານເຫັນຫຼັງສົ່ງ (admin ຕັ້ງຕໍ່ຟອມ)
export type ShowResult = 'none' | 'score' | 'scoreAndAnswers'

export type QuestionResult = { correct: boolean; earned: number; points: number }

// results ມີສະເພາະ showResult = scoreAndAnswers
export type QuizScore = { earned: number; total: number; results?: Record<string, QuestionResult> }

export type MyFormSummary = {
  id: string
  title: string
  description: string
  // scheduled = ຕັ້ງເວລາເປີດໄວ້ ຍັງບໍ່ຮອດ (ສະແດງໃຫ້ຮູ້ລ່ວງໜ້າ, ເປີດຕອບບໍ່ໄດ້)
  status: 'scheduled' | 'open' | 'closed'
  openAt: string | null
  closeAt: string | null
  questionCount: number
  allowEdit: boolean
  isQuiz: boolean
  // ຈັບເວລາຕອບ (ນາທີ), 0 = ບໍ່ຈັບ
  timeLimitMinutes: number
  // ບັງຄັບຕອບ — ມື້ສຸດທ້າຍ (ວັນທີຂອງ closeAt) ຍັງບໍ່ສົ່ງ = Check-out ບໍ່ໄດ້ (server recordCheckOut ກວດ)
  mandatory: boolean
  openedAt: string
  submittedAt: string | null
  score: QuizScore | null
}

// ຈັບເວລາຕອບ — startedAt null = ຍັງບໍ່ກົດ "ເລີ່ມຕອບ" (server ຍັງບໍ່ສົ່ງຄຳຖາມ).
// deadline = ເລີ່ມ + ເວລາຕອບ ແຕ່ບໍ່ເກີນເວລາປິດຟອມ. clockOffsetMs = ໂມງ server − ໂມງເຄື່ອງ (ຄິດຕອນໄດ້ຮັບ)
export type FormTimer = {
  limitMinutes: number
  startedAt: string | null
  deadline: string | null
  expired: boolean
  serverNow: string
  clockOffsetMs: number
}

export type MyForm = {
  form: {
    id: string
    title: string
    description: string
    status: 'open' | 'closed'
    // ປິດຮັບອັດຕະໂນມັດ (ISO) — null = admin ປິດເອງ
    closeAt: string | null
    allowEdit: boolean
    isQuiz: boolean
    showResult: ShowResult
    // ຄະແນນຕໍ່ຂໍ້ (ສະເພາະຂໍ້ທີ່ນັບຄະແນນ)
    questionPoints: Record<string, number>
    timer: FormTimer | null
    // ຮ່າງທີ່ບັນທຶກໄວ້ຢູ່ server (ຟອມຈັບເວລາ, ເລີ່ມແລ້ວ ຍັງບໍ່ສົ່ງ)
    draft: { answers: FormAnswers; updatedAt: string | null } | null
    sections: FormSection[]
  }
  response: {
    answers: FormAnswers
    submittedAt: string
    updatedAt: string
    score: QuizScore | null
    // ເສີຍ — server ສົ່ງໃຫ້ສະເພາະຫຼັງຕອບແລ້ວ ແລະ showResult = scoreAndAnswers
    correctAnswers: Record<string, string[]> | null
  } | null
}

// ຄວາມຍາວສູງສຸດ — ກົງກັບ SHORT_TEXT_MAX / LONG_TEXT_MAX ໃນ functions/src/forms.ts
export const SHORT_TEXT_MAX = 500
export const LONG_TEXT_MAX = 5000

// ວັນທີ/ເວລາ ຕາມເວລາລາວ "dd/mm/yyyy HH:mm" — ບໍ່ຂຶ້ນກັບ timezone ຂອງເຄື່ອງ
const vientianeFormatter = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Vientiane',
  day: '2-digit',
  month: '2-digit',
  year: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})

export function formatFormDateTime(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? '' : vientianeFormatter.format(d).replace(',', '')
}

// ເຫຼືອເວລາໜ້ອຍກວ່າ 24 ຊົ່ວໂມງກ່ອນປິດ — ໃຊ້ເນັ້ນສີເຕືອນ
export const closesSoon = (closeAt: string | null | undefined) =>
  !!closeAt && new Date(closeAt).getTime() - Date.now() < 24 * 60 * 60 * 1000

export const formQuestions = (sections: FormSection[]): FormQuestion[] =>
  sections.flatMap((s) => s.questions ?? [])

// ຄຳຖາມບັງຄັບທີ່ຍັງບໍ່ໄດ້ຕອບ — ກວດກ່ອນສົ່ງ (server ກວດອີກຮອບ)
// ---------- ຂ້າມ section ຕາມຄຳຕອບ ----------
// ສຳເນົາຂອງ nextSectionIndex / visitedSections ໃນ functions/src/forms.ts (server ຄິດຄືນເອງຕອນສົ່ງ) —
// ແກ້ໃຫ້ກົງກັນ. ຂ້າມໄປທາງໜ້າເທົ່ານັ້ນ ຈຶ່ງບໍ່ມີທາງວົນ.
export const SUBMIT_TARGET = '__submit'

const branchingQuestionOf = (section: FormSection) =>
  (section.questions ?? []).find((q) => q.branching && (q.type === 'radio' || q.type === 'dropdown'))

export const formHasBranching = (sections: FormSection[]) =>
  sections.some((s) => !!s.next || !!branchingQuestionOf(s))

// index ຂອງ section ຕໍ່ໄປ; sections.length = ສົ່ງຟອມ
export function nextSectionIndex(sections: FormSection[], index: number, answers: FormAnswers): number {
  const section = sections[index]
  const branching = branchingQuestionOf(section)
  const answer = branching ? answers[branching.id] : undefined
  const target =
    (typeof answer === 'string' ? branching?.options?.find((o) => o.id === answer)?.goTo : undefined) ||
    section.next
  if (!target) return index + 1
  if (target === SUBMIT_TARGET) return sections.length
  const targetIndex = sections.findIndex((s) => s.id === target)
  return targetIndex > index ? targetIndex : index + 1
}

export function visitedSections(sections: FormSection[], answers: FormAnswers): FormSection[] {
  const visited: FormSection[] = []
  for (let i = 0; i < sections.length; i = nextSectionIndex(sections, i, answers)) visited.push(sections[i])
  return visited
}

export function missingRequired(sections: FormSection[], answers: FormAnswers): FormQuestion[] {
  return formQuestions(sections).filter((q) => {
    if (!q.required) return false
    const value = answers[q.id]
    if (value === undefined || value === '') return true
    // ໂຫວດ: ຕ້ອງເລືອກຜູ້ຖືກໂຫວດ ແລະ ໃສ່ເຫດຜົນ
    if (q.type === 'employeeVote') {
      const vote = toVoteAnswer(value)
      return !vote?.uid || !vote.reason.trim()
    }
    if (typeof value === 'string') return !value.trim()
    if (Array.isArray(value)) return value.length === 0
    return false
  })
}

// month "YYYY-MM" → ສະເພາະຟອມທີ່ເປີດ/ປິດໃນເດືອນນັ້ນ (server isFormInMonth); ບໍ່ສົ່ງ = ທຸກເດືອນ
export async function listMyForms(month?: string): Promise<MyFormSummary[]> {
  const fn = httpsCallable<{ month?: string }, { forms: MyFormSummary[] }>(fns(), 'listMyForms')
  return (await fn(month ? { month } : {})).data.forms
}

// ເດືອນທີ່ເລືອກໄດ້ — ສຳເນົາຂອງ selectableFormMonths (functions/src/forms.ts), ແກ້ໃຫ້ກົງກັນ
export const FORM_MONTHS_BACK = 3
const VIENTIANE_OFFSET_MS = 7 * 60 * 60 * 1000

export function selectableFormMonths(now: Date = new Date()): string[] {
  const [y, m] = new Date(now.getTime() + VIENTIANE_OFFSET_MS).toISOString().slice(0, 7).split('-').map(Number)
  return Array.from({ length: FORM_MONTHS_BACK + 1 }, (_, i) =>
    new Date(Date.UTC(y, m - 1 - i, 1)).toISOString().slice(0, 7),
  )
}

const LAO_MONTHS = [
  'ມັງກອນ', 'ກຸມພາ', 'ມີນາ', 'ເມສາ', 'ພຶດສະພາ', 'ມິຖຸນາ',
  'ກໍລະກົດ', 'ສິງຫາ', 'ກັນຍາ', 'ຕຸລາ', 'ພະຈິກ', 'ທັນວາ',
]

export function formatFormMonth(month: string): string {
  const [y, m] = month.split('-').map(Number)
  return `${LAO_MONTHS[m - 1] ?? month} ${y}`
}

export async function getMyForm(formId: string): Promise<MyForm> {
  const fn = httpsCallable<{ formId: string }, MyForm>(fns(), 'getMyForm')
  const data = (await fn({ formId })).data
  const timer = data.form.timer
  if (timer) timer.clockOffsetMs = new Date(timer.serverNow).getTime() - Date.now()
  return data
}

export async function startMyForm(formId: string) {
  const fn = httpsCallable<{ formId: string }, { startedAt: string }>(fns(), 'startMyForm')
  return (await fn({ formId })).data
}

// auto = ສົ່ງເອງຕອນໝົດເວລາ (ບໍ່ແມ່ນຜູ້ໃຊ້ກົດ) — server ເຊື່ອສະເພາະຕອນໃກ້/ໝົດເວລາແທ້
export async function submitFormResponse(formId: string, answers: FormAnswers, auto = false) {
  const fn = httpsCallable<
    { formId: string; answers: FormAnswers; auto: boolean },
    { submittedAt: string; updatedAt: string; score: QuizScore | null }
  >(fns(), 'submitFormResponse')
  return (await fn({ formId, answers, auto })).data
}

// ບັນທຶກຮ່າງຂອງຟອມຈັບເວລາ (forms/{id}/drafts/{uid}) — ຂຽນ Firestore ໂດຍກົງ (ຖືກກວ່າເອີ້ນ function).
// ໝົດເວລາແລ້ວຍັງບໍ່ສົ່ງ → cron syncFormSchedules ສົ່ງຮ່າງນີ້ແທນ. rules ບັງຄັບ updatedAt = ເວລາ server
export function saveFormDraft(formId: string, uid: string, answers: FormAnswers) {
  return setDoc(doc(db, 'forms', formId, 'drafts', uid), { uid, answers, updatedAt: serverTimestamp() })
}
