// Offsite (ອອກວຽກນອກ) check-in/out gate. Pure — no Firestore — so it can be
// unit-tested. services/workOutside.ts does the I/O.
// Mirror of functions/src/offsite-today.ts, which the server enforces in
// recordCheckIn / recordCheckOut — this copy only gates the buttons. Keep in step.

export const NO_OFFSITE_REQUEST_CODE = "no-offsite-request";
export const NO_OFFSITE_REQUEST_MESSAGE = "ຂໍອະໄພ ທ່ານບໍ່ມີລາຍຊື່ ອອກວຽກນອກມື້ນີ້";

export type OffsiteRequestLike = {
  formType?: string;
  status?: string;
  startDate?: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  // Days worked, written since 2026-12 (lib/offsite-work-days.ts in the
  // portal). When present, check-in is allowed only on these days — a rest
  // day ticked "ບໍ່ໄລ່ອັດຕາກິນ" is left out. Older docs: every day of the range.
  workDates?: string[];
  createdByUid?: string;
  requester?: { uid?: string } | null;
  participantIds?: (string | { uid?: string } | null)[];
  participantUids?: string[];
  teammate?: ({ uid?: string } | null)[];
  approvals?: ({ decision?: string } | null)[];
};

// ນັບສະເພາະຄົນທີ່ຢູ່ໃນ teammate — ຜູ້ຂໍ ຫຼື participantIds ຢ່າງດຽວບໍ່ພຽງພໍ
function isOnRequest(r: OffsiteRequestLike, uid: string): boolean {
  return !!r.teammate?.some((t) => t?.uid === uid);
}

function coversDay(r: OffsiteRequestLike, isoDate: string): boolean {
  if (!r.startDate || isoDate < r.startDate || isoDate > (r.endDate || r.startDate)) {
    return false;
  }
  return Array.isArray(r.workDates) ? r.workDates.includes(isoDate) : true;
}

// An approved offsite request (any type except overtime, which has its own
// attendanceOT flow) that has `isoDate` as a work day and lists `uid` in
// teammate, or null.
export function pickTodayOffsiteRequest<T extends OffsiteRequestLike>(
  requests: T[],
  uid: string,
  isoDate: string,
): T | null {
  return (
    requests.find(
      (r) =>
        r.formType !== "overtime" &&
        r.status === "approved" &&
        coversDay(r, isoDate) &&
        isOnRequest(r, uid),
    ) ?? null
  );
}
