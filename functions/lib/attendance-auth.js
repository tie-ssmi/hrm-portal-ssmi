"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.assertCallerOwnsAttendance = assertCallerOwnsAttendance;
exports.assertEmployeeCanAttend = assertEmployeeCanAttend;
const https_1 = require("firebase-functions/v2/https");
// ກົດ: Firebase Auth uid ຕ້ອງເທົ່າກັບ doc id ຂອງ employees/{uid}, ແລະ attendance ຕ້ອງມີ
// uid = userUuid = doc id ພະນັກງານ. ກ່ອນໜ້ານີ້ server ກວດແຕ່ data.uid (optional) ແລ້ວຂຽນ
// `uid: data.uid ?? data.userUuid` — ບັນຊີ Auth ທີ່ uid ຜິດ (email ດຽວກັບພະນັກງານ) ສົ່ງ
// uid = auth uid ແຕ່ userUuid = doc id ພະນັກງານ ຈຶ່ງຜ່ານ ແລະ ຂຽນ attendance ທີ່ uid ≠ userUuid
// (ລາຍງານເດືອນຂອງ HRM ຂ້າມ doc ເຫຼົ່ານັ້ນ). ຕອນນີ້ບັງຄັບ userUuid === auth uid ແລະ ຂຽນ uid ຈາກ userUuid.
// ແຍກອອກຈາກ index.ts ເພື່ອໃຫ້ test import ໄດ້ໂດຍບໍ່ initializeApp/web-push
function assertCallerOwnsAttendance(authUid, userUuid, action) {
    if (typeof userUuid !== "string" || !userUuid) {
        throw new https_1.HttpsError("invalid-argument", "userUuid is required");
    }
    if (userUuid !== authUid) {
        throw new https_1.HttpsError("permission-denied", `Cannot ${action} as another user`);
    }
    return userUuid;
}
// ຄົນລາອອກ/ພົ້ນສະພາບ ຫ້າມ Check-In/Out — ກ່ອນໜ້ານີ້ບໍ່ກວດ ຈຶ່ງມີ attendance ຫຼັງວັນລາອອກ.
// ຕ້ອງກົງກັບ isLoginBlockedEmployee ໃນ HRM functions/src/index.ts (ບໍ່ອີງ resignedAt ຢ່າງດຽວ
// ເພາະ rehire ບໍ່ລ້າງ resignedAt). suspended ບໍ່ກັນ.
const LEFT_STATUSES = new Set([
    "resigned",
    "terminated",
    "retired",
    "delete",
    "deleted",
    "inactive",
]);
function assertEmployeeCanAttend(employee) {
    var _a;
    if (!employee) {
        throw new https_1.HttpsError("permission-denied", "ບໍ່ພົບຂໍ້ມູນພະນັກງານ");
    }
    const status = String((_a = employee.status) !== null && _a !== void 0 ? _a : "").trim().toLowerCase();
    if (employee.isActive === false || LEFT_STATUSES.has(status)) {
        throw new https_1.HttpsError("permission-denied", "ບັນຊີນີ້ຖືກປິດໃຊ້ງານແລ້ວ (ລາອອກ) ບໍ່ສາມາດບັນທຶກເວລາເຂົ້າ-ອອກວຽກໄດ້");
    }
}
//# sourceMappingURL=attendance-auth.js.map