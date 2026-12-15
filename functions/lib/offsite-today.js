"use strict";
// Offsite (ອອກວຽກນອກ) check-in/out gate. Pure — no Firestore — so it can be
// unit-tested. recordCheckIn / recordCheckOut in index.ts do the I/O.
// Client mirror: lib/offsite-today.ts (keep in step).
Object.defineProperty(exports, "__esModule", { value: true });
exports.NO_OFFSITE_REQUEST_MESSAGE = exports.NO_OFFSITE_REQUEST_CODE = void 0;
exports.pickTodayOffsiteRequest = pickTodayOffsiteRequest;
exports.NO_OFFSITE_REQUEST_CODE = "no-offsite-request";
exports.NO_OFFSITE_REQUEST_MESSAGE = "ຂໍອະໄພ ທ່ານບໍ່ມີລາຍຊື່ ອອກວຽກນອກມື້ນີ້";
// ນັບສະເພາະຄົນທີ່ຢູ່ໃນ teammate — ຜູ້ຂໍ ຫຼື participantIds ຢ່າງດຽວບໍ່ພຽງພໍ
function isOnRequest(r, uid) {
    var _a;
    return !!((_a = r.teammate) === null || _a === void 0 ? void 0 : _a.some((t) => (t === null || t === void 0 ? void 0 : t.uid) === uid));
}
function coversDay(r, isoDate) {
    if (!r.startDate || isoDate < r.startDate || isoDate > (r.endDate || r.startDate)) {
        return false;
    }
    return Array.isArray(r.workDates) ? r.workDates.includes(isoDate) : true;
}
// An approved offsite request (any type except overtime, which has its own
// attendanceOT flow) that has `isoDate` as a work day and lists `uid` in
// teammate, or null.
function pickTodayOffsiteRequest(requests, uid, isoDate) {
    var _a;
    return ((_a = requests.find((r) => r.formType !== "overtime" &&
        r.status === "approved" &&
        coversDay(r, isoDate) &&
        isOnRequest(r, uid))) !== null && _a !== void 0 ? _a : null);
}
//# sourceMappingURL=offsite-today.js.map