// ແບບຟອມ / ແບບສອບຖາມ (forms collection, ສ້າງຈາກ admin: ../HRM-System-SSMI services/forms.ts).
// Pure — ບໍ່ມີ Firestore, ບໍ່ມີ initializeApp — ເພື່ອໃຫ້ forms.test.ts import ໄດ້. listMyForms /
// getMyForm / submitFormResponse ໃນ index.ts ເຮັດ I/O.
//
// ກຸ່ມເປົ້າໝາຍ: admin ຄິດ form.audienceKeys ໄວ້ລ່ວງໜ້າ (buildFormAudienceKeys ໃນ admin — ແກ້ໃຫ້ກົງກັນ):
//   "all"            — ທົ່ວລະບົບ
//   "g:{b}:{d}:{s}"  — ສາຂາ ∩ ພະແນກ ∩ ສະຖານະພະນັກງານ ("*" = ບໍ່ກອງ)
//   "emp:{uid}"      — ລາຍບຸກຄົນ
// ພະນັກງານມີສິດຕອບ ຖ້າ key ຂອງຕົນ (employeeAudienceKeys, ຄິດຈາກຂໍ້ມູນປັດຈຸບັນ) ກົງກັບ key ໃດໜຶ່ງ
// ແລະ ບໍ່ຢູ່ໃນ form.audienceExcludedUids (admin ຕັດອອກ — query ບໍ່ໄດ້, ກອງຫຼັງ query).

import { HttpsError } from "firebase-functions/v2/https";

export type FormQuestionType =
  | "shortText"
  | "longText"
  | "radio"
  | "checkbox"
  | "dropdown"
  | "rating"
  | "employeeVote";

// ໂຫວດພະນັກງານດີເດັນ — admin ຄິດລາຍຊື່ຜູ້ຖືກໂຫວດ (snapshot) ຕອນບັນທຶກຟອມ (withVoteCandidates ໃນ admin
// services/forms.ts — ແກ້ໃຫ້ກົງກັນ). ຄຳຕອບ = uid ຂອງຜູ້ຖືກໂຫວດ 1 ຄົນ; ໂຫວດຕົນເອງບໍ່ໄດ້
export type VoteCandidate = {
  uid: string;
  name: string;
  department: string;
  jobTitle: string;
  photo?: string;
};

// goTo: ຕອບຕົວເລືອກນີ້ → ໄປ section ໃດ (ໃຊ້ເມື່ອ question.branching) — ເບິ່ງ nextSectionIndex
export type FormOption = { id: string; label: string; goTo?: string };

export type FormQuestion = {
  id: string;
  type: FormQuestionType;
  title: string;
  description?: string;
  required: boolean;
  options?: FormOption[];
  ratingMax?: number;
  // ສຳເນົາມາຈາກຄັງຄຳຖາມ (admin) — ໃຊ້ຈັດກຸ່ມຕອນສຸ່ມແຍກແຕ່ລະຄົນ
  source?: { bankId: string; questionId: string };
  // ໄປ section ຕາມຄຳຕອບ (ເລືອກຕອບ/Dropdown ເທົ່ານັ້ນ, ໄດ້ 1 ຂໍ້ຕໍ່ section)
  branching?: boolean;
  // employeeVote ເທົ່ານັ້ນ
  candidates?: VoteCandidate[];
};

export type FormSection = {
  id: string;
  title: string;
  description?: string;
  questions: FormQuestion[];
  // ຫຼັງຈາກ section ນີ້: ບໍ່ຕັ້ງ = section ຖັດໄປ, SUBMIT_TARGET = ສົ່ງຟອມ, ຫຼື id ຂອງ section ທາງໜ້າ
  next?: string;
};

// VoteAnswer: ໂຫວດພະນັກງານດີເດັນ — uid ຜູ້ຖືກໂຫວດ + ເຫດຜົນ (ບັງຄັບເມື່ອຄຳຖາມ required)
export type VoteAnswer = { uid: string; reason: string };
export type FormAnswer = string | string[] | number | VoteAnswer;

export const VOTE_REASON_MAX = 1000;

// ຄຳຕອບໂຫວດເກົ່າ (ກ່ອນມີເຫດຜົນ) ເກັບເປັນ uid string — ອ່ານເປັນ VoteAnswer ທີ່ບໍ່ມີເຫດຜົນ
export function toVoteAnswer(value: unknown): VoteAnswer | null {
  if (typeof value === "string") return value ? { uid: value, reason: "" } : null;
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const v = value as Record<string, unknown>;
  if (typeof v.uid !== "string" || (v.reason != null && typeof v.reason !== "string")) return null;
  return { uid: v.uid, reason: typeof v.reason === "string" ? v.reason : "" };
}
export type FormAnswers = Record<string, FormAnswer>;

export type AudienceEmployee = {
  uid: string;
  workLocationUuid?: string;
  departmentUuid?: string;
  employmentStatus?: string;
};

// ---------- ເວລາເປີດ/ປິດ ----------
// status ທີ່ເກັບ: draft | scheduled | open | closed (+ delete). schedule.openAt/closeAt (ISO, UTC) —
// ສະຖານະຈິງຄິດຈາກເວລາປັດຈຸບັນທຸກຄັ້ງ (ແມ່ນຍຳເຖິງວິນາທີ); cron syncFormSchedules ອັບເດດ status ທີ່ເກັບ
// ໃຫ້ກົງ (ທຸກ 5 ນາທີ) ເພື່ອໃຫ້ push ຕອນເປີດ ແລະ ໜ້າ admin ເຫັນສະຖານະຖືກ.
// admin ມີສຳເນົາ effectiveFormStatus (services/forms.ts) — ແກ້ໃຫ້ກົງກັນ.

export type FormSchedule = { openAt?: string | null; closeAt?: string | null };
export type EffectiveStatus = "draft" | "scheduled" | "open" | "closed";

const reached = (iso: string | null | undefined, now: Date) => {
  if (!iso) return false;
  const t = new Date(iso).getTime();
  return !Number.isNaN(t) && now.getTime() >= t;
};

export function effectiveFormStatus(
  status: unknown,
  schedule: FormSchedule | undefined,
  now: Date,
): EffectiveStatus {
  if (status === "closed") return "closed";
  if (status !== "open" && status !== "scheduled") return "draft";
  if (status === "scheduled" && schedule?.openAt && !reached(schedule.openAt, now)) return "scheduled";
  if (reached(schedule?.closeAt, now)) return "closed";
  return "open";
}

// ---------- ບັງຄັບຕອບ ----------
// settings.mandatory (admin ຕິດ "ບັງຄັບຕອບ" ໃນແທັບຜູ້ຕອບ) — ເວລາປິດຄົງທີ່ 23:50 ເວລາລາວ, admin ເລືອກແຕ່ວັນທີ.
// ມື້ສຸດທ້າຍ (ວັນທີຂອງ closeAt ຕາມເວລາລາວ) ຜູ້ທີ່ຍັງບໍ່ສົ່ງ → recordCheckOut ບໍ່ໃຫ້ Check-out.
// admin ມີສຳເນົາ MANDATORY_CLOSE_TIME (services/forms.ts) — ແກ້ໃຫ້ກົງກັນ.

export const MANDATORY_CLOSE_TIME = "23:50";

const VIENTIANE_OFFSET_MS = 7 * 60 * 60 * 1000;

// ISO → "YYYY-MM-DD" ຕາມເວລາລາວ (UTC+7, ບໍ່ມີ DST) — null ຖ້າຮູບແບບຜິດ
export function vientianeDateOf(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return null;
  return new Date(t + VIENTIANE_OFFSET_MS).toISOString().slice(0, 10);
}

/**
 * ຟອມນີ້ບັງຄັບໃຫ້ຕອບກ່ອນ Check-out ໃນມື້ isoDate ບໍ່ — ບັງຄັບຕອບ + ຍັງເປີດຢູ່ + ມື້ນີ້ຄືວັນທີປິດ.
 * (ບໍ່ໄດ້ກວດວ່າຕອບແລ້ວ ຫຼື ຢູ່ໃນກຸ່ມເປົ້າໝາຍ — ຜູ້ເອີ້ນກວດເອງ)
 */
export function isMandatoryDueOn(
  form: { status?: unknown; schedule?: FormSchedule; settings?: { mandatory?: unknown } },
  isoDate: string,
  now: Date,
): boolean {
  if (form.settings?.mandatory !== true) return false;
  if (effectiveFormStatus(form.status, form.schedule, now) !== "open") return false;
  return vientianeDateOf(form.schedule?.closeAt) === isoDate;
}

// ---------- ກັ່ນຕອງລາຍການຕາມເດືອນ (listMyForms) ----------
// portal ເລືອກເດືອນປັດຈຸບັນ ຫຼື ຍ້ອນຫຼັງ 3 ເດືອນ. ຟອມຢູ່ໃນເດືອນ = ຊ່ວງເປີດ [ເປີດ, ປິດ] ຄາບກ່ຽວກັບເດືອນນັ້ນ
// (ເປີດ ຫຼື ປິດ ໃນເດືອນ, ຫຼື ເປີດຂ້າມເດືອນ). ຍັງເປີດຢູ່ = ປິດ "ດຽວນີ້". ລໍຖ້າເປີດ (scheduled) → ເດືອນປັດຈຸບັນເທົ່ານັ້ນ.

export const FORM_MONTHS_BACK = 3;

// "YYYY-MM" ຕາມເວລາລາວ
export function vientianeMonthOf(date: Date): string {
  return new Date(date.getTime() + VIENTIANE_OFFSET_MS).toISOString().slice(0, 7);
}

// ເດືອນທີ່ເລືອກໄດ້: ເດືອນປັດຈຸບັນ + ຍ້ອນຫຼັງ FORM_MONTHS_BACK ເດືອນ (ໃໝ່ → ເກົ່າ)
export function selectableFormMonths(now: Date): string[] {
  const [y, m] = vientianeMonthOf(now).split("-").map(Number);
  return Array.from({ length: FORM_MONTHS_BACK + 1 }, (_, i) => {
    const d = new Date(Date.UTC(y, m - 1 - i, 1));
    return d.toISOString().slice(0, 7);
  });
}

// [ເລີ່ມ, ສິ້ນສຸດ) ຂອງເດືອນ (ms) ຕາມເວລາລາວ — null ຖ້າຮູບແບບຜິດ
export function vientianeMonthRange(month: string): { startMs: number; endMs: number } | null {
  const match = /^(\d{4})-(\d{2})$/.exec(month);
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  if (m < 1 || m > 12) return null;
  return {
    startMs: Date.UTC(y, m - 1, 1) - VIENTIANE_OFFSET_MS,
    endMs: Date.UTC(y, m, 1) - VIENTIANE_OFFSET_MS,
  };
}

const msOf = (iso: string | null | undefined) => {
  if (!iso) return NaN;
  return new Date(iso).getTime();
};

export function isFormInMonth(
  form: {
    status?: unknown;
    schedule?: FormSchedule;
    openedAt?: string;
    closedAt?: string;
    createdAt?: string;
  },
  month: string,
  now: Date,
): boolean {
  const range = vientianeMonthRange(month);
  if (!range) return false;
  const state = effectiveFormStatus(form.status, form.schedule, now);
  if (state === "draft") return false;
  if (state === "scheduled") return month === vientianeMonthOf(now);

  const candidates = [msOf(form.openedAt), msOf(form.schedule?.openAt), msOf(form.createdAt)];
  const startMs = candidates.find((t) => !Number.isNaN(t));
  let endMs = now.getTime();
  if (state === "closed") {
    // ປິດດ້ວຍມື (closedAt) ຫຼື ຮອດເວລາປິດ (schedule.closeAt) — ອັນໃດກ່ອນ
    const ends = [msOf(form.closedAt), msOf(form.schedule?.closeAt)].filter((t) => !Number.isNaN(t));
    endMs = ends.length ? Math.min(...ends, now.getTime()) : (startMs ?? NaN);
  }
  if (startMs === undefined) return !Number.isNaN(endMs) && endMs >= range.startMs && endMs < range.endMs;
  if (Number.isNaN(endMs)) endMs = startMs;
  return startMs < range.endMs && endMs >= range.startMs;
}

// ---------- ຈັບເວລາຕອບ ----------
// settings.timeLimitMinutes > 0 → ພະນັກງານກົດ "ພ້ອມ" (startMyForm) ກ່ອນຈຶ່ງເຫັນຄຳຖາມ; startedAt ເກັບຄັ້ງດຽວ
// (forms/{id}/attempts/{uid}) — ອອກແລ້ວເຂົ້າໃໝ່ ເວລາຍັງນັບຕໍ່. ໝົດເວລາ = ຄົບເວລາຕອບ ຫຼື ຟອມປິດ ແລ້ວແຕ່ອັນໃດກ່ອນ
// (ຟອມປິດ 17:00, ເລີ່ມ 16:50 → ໄດ້ 10 ນາທີ). ໝົດເວລາ (ລວມທັງຟອມທີ່ບໍ່ຈັບເວລາ ຕອນຮອດ closeAt) portal ສົ່ງ
// ຄຳຕອບທີ່ຄ້າງໃຫ້ອັດຕະໂນມັດ (ຂໍ້ບັງຄັບທີ່ບໍ່ໄດ້ຕອບ ຍົກເວັ້ນ).
// admin ມີສຳເນົາ parse (services/forms.ts) — ແກ້ໃຫ້ກົງກັນ.

export const MAX_TIME_LIMIT_MINUTES = 24 * 60;
// ຮັບຄຳຕອບຫຼັງໝົດເວລາໄດ້ອີກໜ້ອຍໜຶ່ງ — ເຄືອຂ່າຍຊ້າ ຕອນສົ່ງອັດຕະໂນມັດ
export const TIMER_GRACE_MS = 60 * 1000;
// ສົ່ງບໍ່ຄົບຂໍ້ບັງຄັບໄດ້ ເມື່ອເຫຼືອເວລາບໍ່ເກີນນີ້ (ໂມງເຄື່ອງຜູ້ໃຊ້ອາດໄວກວ່າ server ເລັກນ້ອຍ)
export const TIMER_PARTIAL_WINDOW_MS = 15 * 1000;

export function toTimeLimitMinutes(raw: unknown): number {
  const n = Math.floor(Number(raw));
  return n > 0 ? Math.min(n, MAX_TIME_LIMIT_MINUTES) : 0;
}

// ເວລາໝົດ (ms) ຂອງຄົນທີ່ເລີ່ມ startedAt — ບໍ່ເກີນເວລາປິດຟອມ
export function attemptDeadline(startedAt: string, limitMinutes: number, closeAt?: string | null): number {
  const byLimit = new Date(startedAt).getTime() + limitMinutes * 60 * 1000;
  const close = closeAt ? new Date(closeAt).getTime() : NaN;
  return Number.isNaN(close) ? byLimit : Math.min(byLimit, close);
}

export const SHORT_TEXT_MAX = 500;
export const LONG_TEXT_MAX = 5000;
export const DEFAULT_RATING_MAX = 5;

// 1 + 1 + 2×2×2 = 10 key — ຕ່ຳກວ່າຂີດ 30 ຄ່າຂອງ array-contains-any
export function employeeAudienceKeys(emp: AudienceEmployee): string[] {
  const withWildcard = (value?: string) => (value ? [value, "*"] : ["*"]);
  const keys = ["all", `emp:${emp.uid}`];
  for (const b of withWildcard(emp.workLocationUuid)) {
    for (const d of withWildcard(emp.departmentUuid)) {
      for (const s of withWildcard(emp.employmentStatus)) {
        keys.push(`g:${b}:${d}:${s}`);
      }
    }
  }
  return keys;
}

export function isInAudience(formKeys: unknown, emp: AudienceEmployee, excludedUids?: unknown): boolean {
  if (!Array.isArray(formKeys)) return false;
  if (Array.isArray(excludedUids) && excludedUids.includes(emp.uid)) return false;
  const mine = new Set(employeeAudienceKeys(emp));
  return formKeys.some((k) => typeof k === "string" && mine.has(k));
}

export function questionsOf(sections: FormSection[]): FormQuestion[] {
  return sections.flatMap((s) => (Array.isArray(s.questions) ? s.questions : []));
}

function optionIds(q: FormQuestion): Set<string> {
  return new Set((q.options ?? []).map((o) => o.id));
}

function invalid(q: FormQuestion, reason: string): never {
  throw new HttpsError("invalid-argument", `ຄຳຖາມ "${q.title}": ${reason}`);
}

// ---------- Quiz ----------
// ເສີຍເກັບແຍກຢູ່ forms/{id}/private/answerKey (admin ອ່ານໄດ້ຢ່າງດຽວ). ກວດສະເພາະ choice type;
// checkbox ຕ້ອງເລືອກຄົບ ແລະ ບໍ່ເກີນ (ກົງກັນທັງຊຸດ) ຈຶ່ງໄດ້ຄະແນນ.
// admin ມີສຳເນົາ gradeAnswers (services/forms.ts) ສຳລັບໜ້າຜົນ — ແກ້ໃຫ້ກົງກັນ.

export type ShowResult = "none" | "score" | "scoreAndAnswers";

export type AnswerKeyEntry = { correct: string[]; points: number };
export type AnswerKey = Record<string, AnswerKeyEntry>;

export type QuestionResult = { correct: boolean; earned: number; points: number };
export type QuizScore = { earned: number; total: number; results: Record<string, QuestionResult> };

export const isChoiceType = (type: FormQuestionType) =>
  type === "radio" || type === "checkbox" || type === "dropdown";

export function toShowResult(value: unknown): ShowResult {
  return value === "score" || value === "scoreAndAnswers" ? value : "none";
}

export function gradeAnswers(
  sections: FormSection[],
  answers: FormAnswers,
  key: AnswerKey,
): QuizScore {
  const results: Record<string, QuestionResult> = {};
  let earned = 0;
  let total = 0;
  for (const q of questionsOf(sections)) {
    const entry = key[q.id];
    if (!entry || !isChoiceType(q.type)) continue;
    const points = Math.max(0, Number(entry.points) || 0);
    const correctIds = new Set(Array.isArray(entry.correct) ? entry.correct : []);
    const value = answers[q.id];
    const given = new Set(Array.isArray(value) ? value : value === undefined ? [] : [String(value)]);
    const correct =
      correctIds.size > 0 &&
      given.size === correctIds.size &&
      [...given].every((id) => correctIds.has(id));
    const got = correct ? points : 0;
    results[q.id] = { correct, earned: got, points };
    earned += got;
    total += points;
  }
  return { earned, total, results };
}

// ---------- ສຸ່ມລຳດັບ ----------
// seed ຈາກ formId + uid → ຄົນດຽວກັນໄດ້ລຳດັບເດີມທຸກຄັ້ງ (reload ບໍ່ປ່ຽນ) ໂດຍບໍ່ຕ້ອງເກັບໄວ້ໃສ.
// ຄຳຕອບອ້າງ id ຈຶ່ງບໍ່ກະທົບການກວດ/ຄິດຄະແນນ.

// FNV-1a 32-bit
function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

// mulberry32
function seededRandom(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function seededShuffle<T>(items: readonly T[], seedText: string): T[] {
  const random = seededRandom(hashSeed(seedText));
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result;
}

export function shuffleSectionsFor(
  sections: FormSection[],
  seedText: string,
  options: { questions: boolean; choices: boolean },
): FormSection[] {
  if (!options.questions && !options.choices) return sections;
  return sections.map((s) => {
    const questions = options.questions
      ? seededShuffle(s.questions ?? [], `${seedText}:${s.id}`)
      : (s.questions ?? []);
    return {
      ...s,
      questions: questions.map((q) =>
        options.choices && isChoiceType(q.type) && q.options
          ? { ...q, options: seededShuffle(q.options, `${seedText}:${q.id}`) }
          : q,
      ),
    };
  });
}

// ---------- ສຸ່ມຄຳຖາມແຍກແຕ່ລະຄົນ ----------
// ຟອມເກັບຄຳຖາມທັງໝົດເປັນ pool; settings.draw.perGroup ບອກວ່າແຕ່ລະຄົນໄດ້ຈັກຂໍ້ຈາກແຕ່ລະກຸ່ມ
// (ກຸ່ມ = ຄັງທີ່ສຳເນົາມາ, ຄຳຖາມທີ່ສ້າງໃນຟອມເອງ = OWN_GROUP). ຂໍ້ທີ່ຖືກແຈກໜ້ອຍສຸດໄດ້ກ່ອນ →
// pool N ຂໍ້ ແຈກຄົນລະ n: floor(N/n) ຄົນທຳອິດໄດ້ຄຳຖາມບໍ່ຊ້ຳກັນເລີຍ, ຫຼັງຈາກນັ້ນວົນແບບສະເໝີກັນ.
// admin ມີສຳເນົາ drawGroupKey (services/forms.ts) — ແກ້ໃຫ້ກົງກັນ.

export const OWN_GROUP = "_form";

export type DrawSettings = { enabled: boolean; perGroup: Record<string, number> };

export const drawGroupKey = (q: FormQuestion) => q.source?.bankId ?? OWN_GROUP;

export function toDrawSettings(raw: unknown): DrawSettings {
  const d = (raw ?? {}) as { enabled?: unknown; perGroup?: unknown };
  const perGroup: Record<string, number> = {};
  if (d.perGroup && typeof d.perGroup === "object") {
    for (const [key, value] of Object.entries(d.perGroup as Record<string, unknown>)) {
      const n = Math.floor(Number(value));
      if (n > 0) perGroup[key] = n;
    }
  }
  return { enabled: d.enabled === true && Object.keys(perGroup).length > 0, perGroup };
}

// ຈຳນວນຂໍ້ທີ່ແຕ່ລະຄົນໄດ້ຈິງ (ບໍ່ເກີນຂະໜາດກຸ່ມ)
export function drawSize(sections: FormSection[], draw: DrawSettings): number {
  const sizes = new Map<string, number>();
  for (const q of questionsOf(sections)) sizes.set(drawGroupKey(q), (sizes.get(drawGroupKey(q)) ?? 0) + 1);
  return Object.entries(draw.perGroup).reduce((sum, [key, n]) => sum + Math.min(n, sizes.get(key) ?? 0), 0);
}

// ເລືອກຂໍ້ທີ່ usage ໜ້ອຍສຸດກ່ອນ; usage ເທົ່າກັນ → ສຸ່ມດ້ວຍ seed (ຄົນຕ່າງກັນໄດ້ຂໍ້ຕ່າງກັນ)
export function drawQuestionIds(
  sections: FormSection[],
  draw: DrawSettings,
  usage: Record<string, number>,
  seedText: string,
): string[] {
  const byGroup = new Map<string, FormQuestion[]>();
  for (const q of questionsOf(sections)) {
    const key = drawGroupKey(q);
    byGroup.set(key, [...(byGroup.get(key) ?? []), q]);
  }
  const picked: string[] = [];
  for (const [key, n] of Object.entries(draw.perGroup)) {
    const pool = byGroup.get(key) ?? [];
    const rank = new Map(seededShuffle(pool, `${seedText}:${key}`).map((q, i) => [q.id, i]));
    const ordered = [...pool].sort(
      (a, b) => (usage[a.id] ?? 0) - (usage[b.id] ?? 0) || rank.get(a.id)! - rank.get(b.id)!,
    );
    picked.push(...ordered.slice(0, n).map((q) => q.id));
  }
  return picked;
}

// ເກັບສະເພາະຂໍ້ທີ່ຢູ່ໃນ ids (ລຳດັບຕາມຟອມ) — ໃຊ້ທັງຕອນສະແດງ, ກວດຄຳຕອບ ແລະ ຄິດຄະແນນ
export function filterSections(sections: FormSection[], ids: readonly string[]): FormSection[] {
  const keep = new Set(ids);
  return sections.map((s) => ({ ...s, questions: (s.questions ?? []).filter((q) => keep.has(q.id)) }));
}

// ---------- ຂ້າມ section ຕາມຄຳຕອບ ----------
// ຂ້າມໄປທາງໜ້າເທົ່ານັ້ນ (ເປົ້າໝາຍທີ່ຢູ່ກ່ອນ ຫຼື ບໍ່ມີແລ້ວ → section ຖັດໄປ) ຈຶ່ງບໍ່ມີທາງວົນ.
// ຄຳຕອບຂອງຄຳຖາມຂ້າມ (goTo ຂອງຕົວເລືອກ) ສຳຄັນກວ່າ section.next.
// admin (services/forms.ts) ແລະ portal (services/forms.ts) ມີສຳເນົາ — ແກ້ໃຫ້ກົງກັນ.

export const SUBMIT_TARGET = "__submit";

export const branchingQuestionOf = (section: FormSection) =>
  (section.questions ?? []).find((q) => q.branching && (q.type === "radio" || q.type === "dropdown"));

// index ຂອງ section ຕໍ່ໄປ; sections.length = ສົ່ງຟອມ
export function nextSectionIndex(sections: FormSection[], index: number, answers: FormAnswers): number {
  const section = sections[index];
  const branching = branchingQuestionOf(section);
  const answer = branching ? answers[branching.id] : undefined;
  const target =
    (typeof answer === "string" ? branching?.options?.find((o) => o.id === answer)?.goTo : undefined) ||
    section.next;
  if (!target) return index + 1;
  if (target === SUBMIT_TARGET) return sections.length;
  const targetIndex = sections.findIndex((s) => s.id === target);
  return targetIndex > index ? targetIndex : index + 1;
}

// section ທີ່ພະນັກງານຜ່ານແທ້ ຕາມຄຳຕອບ (ເລີ່ມ section ທຳອິດ)
export function visitedSections(sections: FormSection[], answers: FormAnswers): FormSection[] {
  const visited: FormSection[] = [];
  for (let i = 0; i < sections.length; i = nextSectionIndex(sections, i, answers)) {
    visited.push(sections[i]);
  }
  return visited;
}

// ຄືນຄຳຕອບທີ່ສະອາດແລ້ວ (ຕັດ id ທີ່ບໍ່ມີໃນຟອມ ແລະ ຄຳຕອບຫວ່າງອອກ) ຫຼື throw invalid-argument.
// partial: ໝົດເວລາຕອບ (ຈັບເວລາ) — ບໍ່ບັງຄັບຂໍ້ required ແຕ່ຍັງກວດຮູບແບບຄຳຕອບ
// voterUid: ຜູ້ຕອບ — ໂຫວດພະນັກງານດີເດັນ ໂຫວດຕົນເອງບໍ່ໄດ້
export function validateAnswers(
  sections: FormSection[],
  raw: unknown,
  options: { partial?: boolean; voterUid?: string } = {},
): FormAnswers {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new HttpsError("invalid-argument", "ຮູບແບບຄຳຕອບບໍ່ຖືກຕ້ອງ");
  }
  const input = raw as Record<string, unknown>;
  const result: FormAnswers = {};

  for (const q of questionsOf(sections)) {
    const value = input[q.id];
    let clean: FormAnswer | undefined;

    switch (q.type) {
      case "shortText":
      case "longText": {
        if (value != null && typeof value !== "string") invalid(q, "ຕ້ອງເປັນຂໍ້ຄວາມ");
        const text = (value ?? "").trim();
        const max = q.type === "shortText" ? SHORT_TEXT_MAX : LONG_TEXT_MAX;
        if (text.length > max) invalid(q, `ຍາວເກີນ ${max} ຕົວອັກສອນ`);
        if (text) clean = text;
        break;
      }
      case "radio":
      case "dropdown": {
        if (value == null || value === "") break;
        if (typeof value !== "string" || !optionIds(q).has(value)) invalid(q, "ຕົວເລືອກບໍ່ຖືກຕ້ອງ");
        clean = value;
        break;
      }
      case "checkbox": {
        if (value == null) break;
        if (!Array.isArray(value)) invalid(q, "ຮູບແບບຄຳຕອບບໍ່ຖືກຕ້ອງ");
        const ids = optionIds(q);
        const picked = [...new Set(value)];
        if (picked.some((v) => typeof v !== "string" || !ids.has(v))) invalid(q, "ຕົວເລືອກບໍ່ຖືກຕ້ອງ");
        if (picked.length > 0) clean = picked as string[];
        break;
      }
      case "employeeVote": {
        if (value == null || value === "") break;
        const vote = toVoteAnswer(value);
        if (!vote) invalid(q, "ຮູບແບບຄຳຕອບບໍ່ຖືກຕ້ອງ");
        const reason = vote.reason.trim();
        // ບໍ່ໄດ້ເລືອກຜູ້ຖືກໂຫວດ = ບໍ່ໄດ້ຕອບ (ເຫດຜົນຢ່າງດຽວບໍ່ນັບ)
        if (!vote.uid) break;
        if (!(q.candidates ?? []).some((c) => c.uid === vote.uid)) invalid(q, "ຜູ້ຖືກໂຫວດບໍ່ຖືກຕ້ອງ");
        if (options.voterUid && vote.uid === options.voterUid) invalid(q, "ໂຫວດຕົນເອງບໍ່ໄດ້");
        if (reason.length > VOTE_REASON_MAX) invalid(q, `ເຫດຜົນຍາວເກີນ ${VOTE_REASON_MAX} ຕົວອັກສອນ`);
        // ຄຳຖາມບັງຄັບຕອບ → ຕ້ອງມີເຫດຜົນນຳ
        if (q.required && !reason && !options.partial) invalid(q, "ກະລຸນາໃສ່ເຫດຜົນທີ່ເລືອກ");
        clean = { uid: vote.uid, reason };
        break;
      }
      case "rating": {
        if (value == null || value === "") break;
        const max = q.ratingMax ?? DEFAULT_RATING_MAX;
        if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > max) {
          invalid(q, `ຄະແນນຕ້ອງຢູ່ລະຫວ່າງ 1–${max}`);
        }
        clean = value;
        break;
      }
    }

    if (clean === undefined) {
      if (q.required && !options.partial) invalid(q, "ກະລຸນາຕອບຄຳຖາມນີ້");
      continue;
    }
    result[q.id] = clean;
  }

  return result;
}

// ຮ່າງຄຳຕອບທີ່ portal ຂຽນເອງ (drafts/{uid}) — ບໍ່ເຊື່ອຮູບແບບ: ກວດເທື່ອລະຂໍ້, ຂໍ້ທີ່ຜິດຮູບແບບຖືກຕັດອອກ
// ແທນທີ່ຈະປະຕິເສດທັງຊຸດ (ຂໍ້ບັງຄັບທີ່ບໍ່ໄດ້ຕອບ ບໍ່ບັງຄັບ). ໃຊ້ຕອນ cron ສົ່ງແທນຄົນທີ່ໝົດເວລາ
export function salvageAnswers(sections: FormSection[], raw: unknown, voterUid?: string): FormAnswers {
  const input = raw && typeof raw === "object" && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const result: FormAnswers = {};
  for (const q of questionsOf(sections)) {
    try {
      Object.assign(
        result,
        validateAnswers([{ id: "_", title: "", questions: [q] }], { [q.id]: input[q.id] }, { partial: true, voterUid }),
      );
    } catch {
      // ຂໍ້ນີ້ຮູບແບບຜິດ — ຂ້າມ
    }
  }
  return result;
}
