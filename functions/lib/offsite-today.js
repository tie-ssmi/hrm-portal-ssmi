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
// A fully-approved offsite request (any type except overtime, which has its own
// attendanceOT flow) that covers `isoDate` and lists `uid` in teammate, or null.
function pickTodayOffsiteRequest(requests, uid, isoDate) {
    var _a;
    return ((_a = requests.find((r) => {
        var _a;
        return r.formType !== "overtime" &&
            r.status === "approved" &&
            ((_a = r.approvals) !== null && _a !== void 0 ? _a : []).every((a) => (a === null || a === void 0 ? void 0 : a.decision) === "approved") &&
            !!r.startDate &&
            r.startDate <= isoDate &&
            isoDate <= (r.endDate || r.startDate) &&
            isOnRequest(r, uid);
    })) !== null && _a !== void 0 ? _a : null);
}
//# sourceMappingURL=offsite-today.js.map