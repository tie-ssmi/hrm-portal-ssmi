"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
var __exportStar = (this && this.__exportStar) || function(m, exports) {
    for (var p in m) if (p !== "default" && !Object.prototype.hasOwnProperty.call(exports, p)) __createBinding(exports, m, p);
};
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
exports.syncFormSchedules = exports.notifyFormOpened = exports.submitFormResponse = exports.startMyForm = exports.getMyForm = exports.listMyForms = exports.logAuditEvent = exports.recordOTCheckOut = exports.recordOTCheckIn = exports.recordCheckOut = exports.recordCheckIn = exports.notifyOffsiteDecisionEmail = exports.notifyNewOffsiteRequest = exports.notifyLeaveDecisionEmail = exports.notifyNewLeaveRequest = exports.checkAttendanceAt814 = exports.checkAttendanceAt800 = exports.backfillUserRoleMirrors = exports.syncEmployeeMirrors = exports.getServerTime = void 0;
const admin = __importStar(require("firebase-admin"));
const https_1 = require("firebase-functions/v2/https");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const firestore_1 = require("firebase-functions/v2/firestore");
const web_push_1 = __importDefault(require("web-push"));
const resend_1 = require("./email/resend");
const attendance_auth_1 = require("./attendance-auth");
const offsite_today_1 = require("./offsite-today");
const attendance_ot_1 = require("./attendance-ot");
const special_policy_1 = require("./special-policy");
const forms_1 = require("./forms");
const portal_leave_email_1 = require("./email/portal-leave-email");
const leave_recipient_resolver_1 = require("./email/leave-recipient-resolver");
const portal_offsite_email_1 = require("./email/portal-offsite-email");
const offsite_recipient_resolver_1 = require("./email/offsite-recipient-resolver");
if (admin.apps.length === 0) {
    admin.initializeApp();
}
// VAPID keys ພ້ອມໃຊ້ທີ່ module level ໃນ Cloud Functions v2 (process.env ຖືກ inject ກ່ອນ function run)
// ເອີ້ນຄັ້ງດຽວທີ່ module level — ບໍ່ຕ້ອງເອີ້ນຊ້ຳທຸກ invocation
if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
    web_push_1.default.setVapidDetails("mailto:admin@ssmi-hrm.com", process.env.VAPID_PUBLIC_KEY, process.env.VAPID_PRIVATE_KEY);
}
const TIMEZONE = "Asia/Vientiane";
function getVientianeParts() {
    const now = new Date();
    const formatter = new Intl.DateTimeFormat("en-GB", {
        timeZone: TIMEZONE,
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        hour12: false,
    });
    const parts = formatter.formatToParts(now);
    const get = (type) => { var _a, _b; return (_b = (_a = parts.find((p) => p.type === type)) === null || _a === void 0 ? void 0 : _a.value) !== null && _b !== void 0 ? _b : "00"; };
    const day = get("day");
    const month = get("month");
    const year = get("year");
    const hour = get("hour");
    const minute = get("minute");
    return {
        date: `${day}-${month}-${year}`,
        isoDate: `${year}-${month}-${day}`,
        checkTime: `${hour}:${minute}`,
        status: "present",
    };
}
function toMinuteOfDay(hour, minute) {
    return hour * 60 + minute;
}
// ເວລາ check in / out ຕັ້ງຈາກ admin (adminSettings/attendanceTimes). cache 60 ວິ ຕໍ່ instance —
// ແກ້ໃນ admin ແລ້ວມີຜົນພາຍໃນ 1 ນາທີ. ອ່ານບໍ່ໄດ້ → ຄ່າທີ່ cache ໄວ້ ຫຼື default (ເວລາເດີມ)
const ATTENDANCE_TIMES_CACHE_MS = 60 * 1000;
let attendanceTimesCache = null;
async function getAttendanceTimes() {
    var _a;
    if (attendanceTimesCache &&
        Date.now() - attendanceTimesCache.fetchedAt < ATTENDANCE_TIMES_CACHE_MS) {
        return attendanceTimesCache.value;
    }
    try {
        const snap = await admin
            .firestore()
            .collection("adminSettings")
            .doc("attendanceTimes")
            .get();
        const value = (0, special_policy_1.parseAttendanceTimes)(snap.data());
        attendanceTimesCache = { value, fetchedAt: Date.now() };
        return value;
    }
    catch (err) {
        console.warn("[attendanceTimes] failed to read adminSettings/attendanceTimes", err);
        return (_a = attendanceTimesCache === null || attendanceTimesCache === void 0 ? void 0 : attendanceTimesCache.value) !== null && _a !== void 0 ? _a : special_policy_1.DEFAULT_ATTENDANCE_TIMES;
    }
}
// ກໍລະນີຂອງມື້ສຳລັບ check-in: ລາເຄິ່ງເຊົ້າ > ອອກວຽກນອກ > ລາເຄິ່ງບ່າຍ > ປົກກະຕິ
function checkInBaseCase(dayLeaveStatus, isOffsite) {
    if (dayLeaveStatus === "morning_leave")
        return "morningLeave";
    if (isOffsite)
        return "offsite";
    if (dayLeaveStatus === "afternoon_leave")
        return "afternoonLeave";
    return "normal";
}
const callableCorsOrigins = [
    "http://localhost:3000",
    "http://127.0.0.1:3000",
    "https://hrmapp.ssmilaos.com", // Production web app
    "https://demohrm.ssmilaos.com", // Staging
    /^https:\/\/.*\.web\.app$/,
    /^https:\/\/.*\.firebaseapp\.com$/,
];
async function getDayLeaveStatus(userUuid, isoDate) {
    var _a, _b, _c, _d;
    if (!userUuid)
        return "none";
    let afternoonLeave = false;
    const snapshot = await admin
        .firestore()
        .collection("leaves")
        .where("leaveUserUuid", "==", userUuid)
        .where("status", "==", "approved")
        .get();
    for (const d of snapshot.docs) {
        const leave = d.data();
        const startDate = (_a = leave.startDate) !== null && _a !== void 0 ? _a : "";
        const endDate = (_b = leave.endDate) !== null && _b !== void 0 ? _b : "";
        const startPeriod = ((_c = leave.startPeriod) !== null && _c !== void 0 ? _c : "morning").toLowerCase();
        // ຮັກສາ 'monning' ໄວ້ເພື່ອ compatibility ກັບຂໍ້ມູນເກົ່າ
        const rawEnd = ((_d = leave.endPeriod) !== null && _d !== void 0 ? _d : "afternoon").toLowerCase();
        const endPeriod = rawEnd === "monning" ? "morning" : rawEnd;
        if (!startDate || !endDate || isoDate < startDate || isoDate > endDate)
            continue;
        // ວັນກາງ — ລາພັກທັງໝົດ
        if (isoDate > startDate && isoDate < endDate)
            return "blocked";
        if (isoDate === startDate && isoDate === endDate) {
            if (startPeriod === "morning" && endPeriod === "afternoon")
                return "blocked";
            if (endPeriod === "morning")
                return "morning_leave";
            afternoonLeave = true; // ລາພັກບ່າຍ — Check-In ໄດ້
            continue;
        }
        if (isoDate === startDate) {
            if (startPeriod === "morning")
                return "blocked";
            afternoonLeave = true; // ເລີ່ມບ່າຍ — Check-In ໄດ້
            continue;
        }
        // isoDate === endDate (isoDate > startDate)
        return endPeriod === "afternoon" ? "blocked" : "morning_leave";
    }
    return afternoonLeave ? "afternoon_leave" : "none";
}
// ນະໂຍບາຍພິເສດ (specialPolicy) ທີ່ຄຸ້ມ uid ໃນວັນ isoDate, ລວມເປັນອັນດຽວແລ້ວ. query ດ້ວຍ
// array-contains ຢ່າງດຽວ ແລ້ວກັ່ນ status/ວັນທີ ໃນໂຄ້ດ — ບໍ່ຕ້ອງມີ composite index
// (ຄືກັບ findTodayOTRequest). ອ່ານບໍ່ໄດ້ → ຖືວ່າບໍ່ມີນະໂຍບາຍ (ເວລາປົກກະຕິ).
async function getTodaySpecialPolicy(uid, isoDate) {
    try {
        const snap = await admin
            .firestore()
            .collection("specialPolicy")
            .where("staffUuids", "array-contains", uid)
            .get();
        const policies = snap.docs.map((d) => (Object.assign({ id: d.id }, d.data())));
        return (0, special_policy_1.resolvePolicyTimes)((0, special_policy_1.pickActivePolicies)(policies, uid, isoDate));
    }
    catch (err) {
        console.warn(`[specialPolicy] failed to resolve policy for ${uid}`, err);
        return null;
    }
}
// field ທີ່ບັນທຶກລົງ attendance ເມື່ອມີນະໂຍບາຍ — ໃຫ້ recordCheckOut / ລາຍງານ ອ່ານຄືນໄດ້
// ໂດຍບໍ່ຕ້ອງອີງໃສ່ນະໂຍບາຍທີ່ອາດຖືກແກ້/ລຶບພາຍຫຼັງ
function policyAttendanceFields(policy, policyChoice) {
    // custom ທີ່ບໍ່ມີ choice (check-in ຫຼັງ lateUntil) = ບໍ່ໄດ້ໃຊ້ນະໂຍບາຍ — ບໍ່ບັນທຶກ ເພື່ອບໍ່ໃຫ້
    // penalty / ເວລາເລີກ ອ່ານ policyLateUntil / policyLeaveFrom ໄປໃຊ້
    if (!policy || (policy.isCustom && !policyChoice))
        return {};
    return Object.assign(Object.assign(Object.assign({ specialPolicyId: policy.policyId }, (policy.lateUntilMin != null ? { policyLateUntil: (0, special_policy_1.minutesToHhmm)(policy.lateUntilMin) } : {})), (policy.leaveFromMin != null ? { policyLeaveFrom: (0, special_policy_1.minutesToHhmm)(policy.leaveFromMin) } : {})), (policyChoice ? { policyChoice } : {}));
}
// =========================================================================
// 🌐 1. ດຶງເວລາ Server
// =========================================================================
exports.getServerTime = (0, https_1.onCall)({ region: "asia-southeast1", cors: callableCorsOrigins, invoker: "public" }, async (request) => {
    var _a;
    const { date, checkTime, isoDate } = getVientianeParts();
    const [hourStr, minuteStr] = checkTime.split(":");
    const hour = parseInt(hourStr, 10);
    const minute = parseInt(minuteStr, 10);
    const userUuid = typeof ((_a = request.data) === null || _a === void 0 ? void 0 : _a.userUuid) === "string"
        ? request.data.userUuid
        : undefined;
    const [dayLeaveStatus, times] = await Promise.all([
        getDayLeaveStatus(userUuid, isoDate),
        getAttendanceTimes(),
    ]);
    const status = (0, special_policy_1.computeBaseCheckInStatus)(toMinuteOfDay(hour, minute), checkInBaseCase(dayLeaveStatus), times);
    const isLate = status === "late";
    return { date, isoDate, checkTime, status, isLate, timestamp: Date.now() };
});
// =========================================================================
// 🔐 1b. SYNC userRoles/{uid} + employeeCompensation/{uid} FROM employees/{uid}
//
// employees/{uid} stays client-writable (within the security-rules field
// allowlist) and the admin repo (HRM-System-SSMI) is still the only place
// that assigns `rolesUid` or edits `salary` — this function does not change
// that. It mirrors those two fields into collections that firestore.rules
// trusts for permission checks (userRoles) and that are properly access-
// scoped for pay data (employeeCompensation), without requiring the admin
// repo to change how or where it writes. Deleting `salary`/`rolesUid` from
// employees entirely is a follow-up that needs the admin repo updated in
// lockstep (see the migration plan's hand-off checklist).
// =========================================================================
exports.syncEmployeeMirrors = (0, firestore_1.onDocumentWritten)({ document: "employees/{docId}", region: "asia-southeast1" }, async (event) => {
    var _a, _b, _c, _d;
    const before = (_b = (_a = event.data) === null || _a === void 0 ? void 0 : _a.before) === null || _b === void 0 ? void 0 : _b.data();
    const after = (_d = (_c = event.data) === null || _c === void 0 ? void 0 : _c.after) === null || _d === void 0 ? void 0 : _d.data();
    // Some legacy employee docs have a Firestore doc ID that doesn't match
    // their `uid` field (see the fallback query in lib/employees.ts
    // resolveEmployeeDocRef) — the `uid` field, not the doc ID, is this
    // codebase's primary key convention, so mirrors must be keyed by it or
    // client-side lookups keyed by the real auth uid would miss them.
    const uid = (after === null || after === void 0 ? void 0 : after.uid) || (before === null || before === void 0 ? void 0 : before.uid) || event.params.docId;
    if (!uid)
        return;
    const db = admin.firestore();
    // Document deleted — clean up the mirrors too.
    if (!after) {
        await Promise.all([
            db.collection("userRoles").doc(uid).delete(),
            db.collection("employeeCompensation").doc(uid).delete(),
        ]);
        return;
    }
    const writes = [];
    // The `uid` field gets repointed at a different Firebase Auth user
    // whenever an account is re-linked — lib/employees.ts
    // updateEmployeeUidByEmail used to do exactly that after an email change
    // (removed: the portal now requires auth uid === employees doc id and HR
    // relinks with HRM-System-SSMI/functions/scripts/relink-auth-uid.js), when
    // the person signs in with a Google account the old uid never belonged
    // to. Both mirrors are keyed by uid, so that rename used to orphan
    // userRoles/{oldUid} and — since rolesUid/salary themselves did not
    // change — nothing ever created userRoles/{newUid}. The employee could
    // then sign in but resolve no role at all (no menus, no approval rights).
    // Treat a uid change as "move both mirrors to the new key".
    const previousUid = before === null || before === void 0 ? void 0 : before.uid;
    const uidChanged = !!previousUid && previousUid !== uid;
    if (uidChanged) {
        writes.push(db.collection("userRoles").doc(previousUid).delete(), db.collection("employeeCompensation").doc(previousUid).delete());
    }
    if (uidChanged || after.rolesUid !== (before === null || before === void 0 ? void 0 : before.rolesUid)) {
        writes.push(after.rolesUid
            ? db
                .collection("userRoles")
                .doc(uid)
                .set({
                uid,
                roleId: after.rolesUid,
                syncedAt: admin.firestore.FieldValue.serverTimestamp(),
            })
            : db.collection("userRoles").doc(uid).delete());
    }
    if (uidChanged || after.salary !== (before === null || before === void 0 ? void 0 : before.salary)) {
        writes.push(after.salary != null
            ? db
                .collection("employeeCompensation")
                .doc(uid)
                .set({
                uid,
                currency: "LAK",
                current: { baseSalary: after.salary },
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true })
            : db.collection("employeeCompensation").doc(uid).delete());
    }
    await Promise.all(writes);
});
// =========================================================================
// 🔐 1c. ONE-TIME BACKFILL — userRoles/{uid} + employeeCompensation/{uid}
//        FOR EMPLOYEES THAT PRE-DATE syncEmployeeMirrors
//
// syncEmployeeMirrors only writes on a rolesUid/salary *change* — it never
// retroactively creates mirrors for existing employees whose role hasn't
// been touched since it was deployed. This callable does that one-time
// catch-up. Safe to re-run (set(), not create()).
//
// Admin-gated the same way firestore.rules' isAdmin() resolves it — off
// employees/{uid}.rolesUid directly, not userRoles — so this doesn't
// depend on the very collection it's backfilling.
// =========================================================================
exports.backfillUserRoleMirrors = (0, https_1.onCall)({ region: "asia-southeast1" }, async (request) => {
    var _a, _b, _c;
    if (!request.auth) {
        throw new https_1.HttpsError("unauthenticated", "Must be signed in");
    }
    const db = admin.firestore();
    const callerDoc = await db.collection("employees").doc(request.auth.uid).get();
    const callerRolesUid = (_a = callerDoc.data()) === null || _a === void 0 ? void 0 : _a.rolesUid;
    const callerRoleDoc = callerRolesUid
        ? await db.collection("roles").doc(callerRolesUid).get()
        : null;
    if (!((_c = (_b = callerRoleDoc === null || callerRoleDoc === void 0 ? void 0 : callerRoleDoc.data()) === null || _b === void 0 ? void 0 : _b.role) === null || _c === void 0 ? void 0 : _c.loginAdmin)) {
        throw new https_1.HttpsError("permission-denied", "Admin only");
    }
    const employeesSnap = await db.collection("employees").get();
    let batch = db.batch();
    let opsInBatch = 0;
    let userRolesWritten = 0;
    let compensationWritten = 0;
    const BATCH_LIMIT = 400; // Firestore hard cap is 500 writes/batch
    const flushIfNeeded = async () => {
        if (opsInBatch >= BATCH_LIMIT) {
            await batch.commit();
            batch = db.batch();
            opsInBatch = 0;
        }
    };
    for (const doc of employeesSnap.docs) {
        const data = doc.data();
        const uid = data.uid || doc.id;
        if (!uid)
            continue;
        if (data.rolesUid) {
            batch.set(db.collection("userRoles").doc(uid), {
                uid,
                roleId: data.rolesUid,
                syncedAt: admin.firestore.FieldValue.serverTimestamp(),
            });
            opsInBatch++;
            userRolesWritten++;
            await flushIfNeeded();
        }
        if (data.salary != null) {
            batch.set(db.collection("employeeCompensation").doc(uid), {
                uid,
                currency: "LAK",
                current: { baseSalary: data.salary },
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            }, { merge: true });
            opsInBatch++;
            compensationWritten++;
            await flushIfNeeded();
        }
    }
    if (opsInBatch > 0) {
        await batch.commit();
    }
    return {
        employeesScanned: employeesSnap.size,
        userRolesWritten,
        compensationWritten,
    };
});
// =========================================================================
// 🔔 2. ກວດສອບ + ສົ່ງ Push Notification ແຈ້ງເຕືອນ
// =========================================================================
const PUSH_BATCH_SIZE = 20;
// Sends to one device doc under employees/{uid}/devices — replaces the old
// single pushSubscription field so an employee with a phone + a desktop
// gets notified on both, not just whichever logged in most recently. On a
// dead subscription (410/404), only that one device doc is removed.
async function sendToDevice(db, employeeUid, deviceDoc, payload, tag) {
    var _a;
    const data = deviceDoc.data();
    const subscription = {
        endpoint: data.endpoint,
        keys: data.keys,
        expirationTime: (_a = data.expirationTime) !== null && _a !== void 0 ? _a : null,
    };
    if (!subscription.endpoint || !subscription.keys)
        return false;
    return web_push_1.default
        .sendNotification(subscription, payload)
        .then(() => true)
        .catch(async (err) => {
        if (err.statusCode === 410 || err.statusCode === 404) {
            await db
                .collection("employees")
                .doc(employeeUid)
                .collection("devices")
                .doc(deviceDoc.id)
                .delete();
            console.warn(`[${tag}]: removed stale device ${deviceDoc.id} for ${employeeUid}`);
        }
        else {
            console.error(`[${tag}]: failed to notify ${employeeUid}/${deviceDoc.id}:`, err);
        }
        return false;
    });
}
async function sendAttendanceReminder(tag) {
    const { isoDate } = getVientianeParts();
    console.log(`[Cron ${tag}]: checking not-checked-in for ${isoDate}`);
    const db = admin.firestore();
    const snapshot = await db
        .collection("attendance")
        .where("dateKey", "==", isoDate)
        .where("status", "==", "not_checked_in")
        .get();
    if (snapshot.empty) {
        console.log(`[Cron ${tag}]: all employees checked in today.`);
        return;
    }
    const payload = JSON.stringify({
        title: "🚨 ເຕືອນ Check-in ເຂົ້າວຽກ!",
        body: "ຮອດເວລາແລ້ວ! ກະລຸນາກົດບັນທຶກເວລາເຂົ້າວຽກຂອງທ່ານຕອນນີ້.",
        icon: "/apple-icon.png",
        badge: "/SSMI.svg",
        url: "/dashboard/attendance",
    });
    const userUids = [
        ...new Set(snapshot.docs.map((d) => d.data().uid).filter(Boolean)),
    ];
    const employeeRefs = userUids.map((uid) => db.collection("employees").doc(uid));
    const employeeDocs = await db.getAll(...employeeRefs);
    // ຜູ້ທີ່ມີນະໂຍບາຍພິເສດມື້ນີ້ ໃຫ້ມາທັນຫຼັງເວລາມາທັນປົກກະຕິ — ບໍ່ແຈ້ງ "ໃກ້ຈະສາຍ" ຜິດໆ.
    // ອ່ານ specialPolicy ທັງໝົດຄັ້ງດຽວ (ບໍ່ query ຕໍ່ຄົນ). ອ່ານບໍ່ໄດ້ → ແຈ້ງເຕືອນທຸກຄົນຄືເກົ່າ
    const lateMorningUids = new Set();
    try {
        const normalPresentUntil = (await getAttendanceTimes()).normal.presentUntil;
        const policySnap = await db.collection("specialPolicy").get();
        const policies = policySnap.docs.map((d) => (Object.assign({ id: d.id }, d.data())));
        for (const uid of userUids) {
            const policy = (0, special_policy_1.resolvePolicyTimes)((0, special_policy_1.pickActivePolicies)(policies, uid, isoDate));
            if ((policy === null || policy === void 0 ? void 0 : policy.lateUntilMin) != null && policy.lateUntilMin > normalPresentUntil) {
                lateMorningUids.add(uid);
            }
        }
    }
    catch (err) {
        console.warn(`[Cron ${tag}]: failed to read specialPolicy`, err);
    }
    // ກັ່ນກອງ employee ທີ່ແຈ້ງເຕືອນແລ້ວໃນ tag ນີ້ (ກັນແຈ້ງເຕືອນຊ້ຳ)
    const notifiedField = `notified_${tag}`;
    const eligibleDocs = employeeDocs.filter((empDoc) => {
        if (!empDoc.exists)
            return false;
        if (lateMorningUids.has(empDoc.id))
            return false;
        const data = empDoc.data();
        if ((data === null || data === void 0 ? void 0 : data[notifiedField]) === isoDate)
            return false;
        return true;
    });
    const allResults = [];
    for (let i = 0; i < eligibleDocs.length; i += PUSH_BATCH_SIZE) {
        const batchDocs = eligibleDocs.slice(i, i + PUSH_BATCH_SIZE);
        const batchResults = await Promise.all(batchDocs.map(async (empDoc) => {
            const devicesSnap = await db
                .collection("employees")
                .doc(empDoc.id)
                .collection("devices")
                .get();
            if (devicesSnap.empty)
                return false;
            const deviceResults = await Promise.all(devicesSnap.docs.map((deviceDoc) => sendToDevice(db, empDoc.id, deviceDoc, payload, tag)));
            const anySent = deviceResults.some(Boolean);
            if (anySent) {
                await db
                    .collection("employees")
                    .doc(empDoc.id)
                    .update({ [notifiedField]: isoDate });
            }
            return anySent;
        }));
        allResults.push(...batchResults);
    }
    const notified = allResults.filter(Boolean).length;
    console.log(`[Cron ${tag}]: Notified ${notified} / ${eligibleDocs.length} eligible (${snapshot.size} not checked in)`);
}
// =========================================================================
// ⏰ 3. CRON JOB 08:00 (ຈັນ–ສຸກ)
// =========================================================================
exports.checkAttendanceAt800 = (0, scheduler_1.onSchedule)({ schedule: "0 8 * * 1-5", timeZone: TIMEZONE, region: "asia-southeast1" }, async () => {
    await sendAttendanceReminder("0800");
});
// =========================================================================
// ⏰ 4. CRON JOB 08:14 (ຈັນ–ສຸກ)
// =========================================================================
exports.checkAttendanceAt814 = (0, scheduler_1.onSchedule)({ schedule: "14 8 * * 1-5", timeZone: TIMEZONE, region: "asia-southeast1" }, async () => {
    await sendAttendanceReminder("0814");
});
// =========================================================================
// 🔔 4b. ແຈ້ງເຕືອນ APPROVER ເມື່ອມີໃບລາພັກ / ຄຳຂໍອອກນອກສະຖານທີ່ໃໝ່
// (real server push — ໄດ້ຮັບເຖິງແມ່ນປິດແອັບ, ຕ່າງຈາກ client-side Notification
// ໃນ NotificationProvider.tsx ທີ່ໄດ້ຮັບສະເພາະຕອນເປີດແທັບຄ້າງໄວ້)
// =========================================================================
// payload: string ດຽວກັນທຸກຄົນ, ຫຼື function ສ້າງ payload ຕໍ່ຄົນ (ເຊັ່ນ ມີ badgeCount ຂອງແຕ່ລະຄົນ)
async function sendPushToEmployeeDocs(employeeDocs, payload, tag) {
    const db = admin.firestore();
    let notified = 0;
    for (let i = 0; i < employeeDocs.length; i += PUSH_BATCH_SIZE) {
        const batchDocs = employeeDocs.slice(i, i + PUSH_BATCH_SIZE);
        const results = await Promise.all(batchDocs.map(async (empDoc) => {
            const devicesSnap = await db
                .collection("employees")
                .doc(empDoc.id)
                .collection("devices")
                .get();
            if (devicesSnap.empty)
                return false;
            const body = typeof payload === "string" ? payload : await payload(empDoc);
            const deviceResults = await Promise.all(devicesSnap.docs.map((deviceDoc) => sendToDevice(db, empDoc.id, deviceDoc, body, tag)));
            return deviceResults.some(Boolean);
        }));
        notified += results.filter(Boolean).length;
    }
    return notified;
}
const refId = (v) => typeof v === "string" ? v : (v === null || v === void 0 ? void 0 : v.uuid) || (v === null || v === void 0 ? void 0 : v.uid) || (v === null || v === void 0 ? void 0 : v.id) || undefined;
function isPendingAtDepartmentHead(data) {
    return (Array.isArray(data.approvals) &&
        data.approvals.some((a) => (a === null || a === void 0 ? void 0 : a.role) === "departmentHead" && (a === null || a === void 0 ? void 0 : a.decision) === "pending"));
}
async function countPendingApprovals(db, uid, emp, ctx) {
    var _a, _b, _c;
    const workLocationId = refId(emp.workLocation);
    const departmentId = refId(emp.department);
    if (!workLocationId || !departmentId)
        return 0;
    // ສິດອ່ານແບບດຽວກັບ resolveEmployeesWithRoleFlag: userRoles/{uid}.roleId → roles/{id}.role
    const userRole = await db.collection("userRoles").doc(uid).get();
    const roleId = (_a = userRole.data()) === null || _a === void 0 ? void 0 : _a.roleId;
    if (!roleId)
        return 0;
    (_b = ctx.rolesById) !== null && _b !== void 0 ? _b : (ctx.rolesById = db
        .collection("roles")
        .get()
        .then((s) => new Map(s.docs.map((d) => { var _a, _b; return [d.id, ((_b = (_a = d.data()) === null || _a === void 0 ? void 0 : _a.role) !== null && _b !== void 0 ? _b : {})]; }))));
    const perms = (_c = (await ctx.rolesById).get(roleId)) !== null && _c !== void 0 ? _c : {};
    const canBranch = perms.approveBranch === true;
    if (!canBranch && perms.approveDepartment !== true)
        return 0;
    const leavesQ = canBranch
        ? db.collection("leaves")
            .where("status", "==", "pending")
            .where("workLocationUid", "==", workLocationId)
        : db.collection("leaves")
            .where("status", "==", "pending")
            .where("workLocationUid", "==", workLocationId)
            .where("departmentUid", "==", departmentId);
    const workQ = canBranch
        ? db.collection("workOutside")
            .where("status", "==", "pending")
            .where("requester.workLocation.uuid", "==", workLocationId)
        : db.collection("workOutside")
            .where("status", "==", "pending")
            .where("departmentUid", "==", departmentId);
    const [leaves, works] = await Promise.all([leavesQ.get(), workQ.get()]);
    const leaveCount = leaves.docs.filter((d) => {
        const data = d.data();
        return data.leaveUserUuid !== uid && isPendingAtDepartmentHead(data);
    }).length;
    const workCount = works.docs.filter((d) => {
        var _a, _b, _c, _d, _e, _f;
        const data = d.data();
        const loc = data.requesterWorkLocationUid ||
            ((_b = (_a = data.requester) === null || _a === void 0 ? void 0 : _a.workLocation) === null || _b === void 0 ? void 0 : _b.uid) ||
            ((_d = (_c = data.requester) === null || _c === void 0 ? void 0 : _c.workLocation) === null || _d === void 0 ? void 0 : _d.uuid) ||
            ((_f = (_e = data.requester) === null || _e === void 0 ? void 0 : _e.workLocation) === null || _f === void 0 ? void 0 : _f.id);
        return loc === workLocationId && data.createdByUid !== uid && isPendingAtDepartmentHead(data);
    }).length;
    return leaveCount + workCount;
}
async function countOpenUnansweredForms(db, uid, emp, ctx) {
    var _a, _b, _c;
    // ອ່ານຟອມຄັ້ງດຽວຕໍ່ການສົ່ງ push (ໃຊ້ຮ່ວມທຸກຜູ້ຮັບ). status ທີ່ເກັບອາດຊ້າກວ່າ schedule
    // ສູງສຸດ 5 ນາທີ (syncFormSchedules) → ອ່ານ scheduled ນຳ ແລ້ວໃຊ້ formState ຕັດສິນ
    (_a = ctx.openForms) !== null && _a !== void 0 ? _a : (ctx.openForms = db
        .collection("forms")
        .where("status", "in", ["open", "scheduled"])
        .get()
        .then((s) => s.docs.filter((d) => formState(d.data()) === "open")));
    const audienceEmp = {
        uid,
        workLocationUuid: ((_b = emp.workLocation) === null || _b === void 0 ? void 0 : _b.uuid) || undefined,
        departmentUuid: ((_c = emp.department) === null || _c === void 0 ? void 0 : _c.uuid) || undefined,
        employmentStatus: emp.employmentStatus || undefined,
    };
    const mine = (await ctx.openForms).filter((d) => {
        const form = d.data();
        return (0, forms_1.isInAudience)(form.audienceKeys, audienceEmp, form.audienceExcludedUids);
    });
    if (mine.length === 0)
        return 0;
    const responses = await db.getAll(...mine.map((d) => d.ref.collection("responses").doc(uid)));
    return responses.filter((r) => { var _a; return !((_a = r.data()) === null || _a === void 0 ? void 0 : _a.submittedAt); }).length;
}
async function computeBadgeCount(db, empDoc, ctx) {
    var _a;
    const emp = (_a = empDoc.data()) !== null && _a !== void 0 ? _a : {};
    const [approvals, forms] = await Promise.all([
        countPendingApprovals(db, empDoc.id, emp, ctx),
        countOpenUnansweredForms(db, empDoc.id, emp, ctx),
    ]);
    return approvals + forms;
}
// payload ຕໍ່ຄົນ ທີ່ມີ badgeCount. ນັບບໍ່ໄດ້ → ສົ່ງໂດຍບໍ່ມີ badgeCount (sw.js ບໍ່ແຕະເລກເກົ່າ)
function payloadWithBadge(base, tag) {
    const db = admin.firestore();
    const ctx = {};
    return async (empDoc) => {
        try {
            const badgeCount = await computeBadgeCount(db, empDoc, ctx);
            return JSON.stringify(Object.assign(Object.assign({}, base), { badgeCount }));
        }
        catch (err) {
            console.warn(`[${tag}]: badge count failed for ${empDoc.id}`, err);
            return JSON.stringify(base);
        }
    };
}
// Role resolution used to live here as resolveApproversForFlag. It now sits
// in ./email/leave-recipient-resolver so the push path and the email path
// share one implementation — see that file for why permissions are read via
// roles → userRoles → employees rather than off an employees field.
const resolveApproversForFlag = leave_recipient_resolver_1.resolveEmployeesWithRoleFlag;
function approvalSlot(leave, role) {
    var _a;
    return (_a = leave.approvals) === null || _a === void 0 ? void 0 : _a.find((a) => (a === null || a === void 0 ? void 0 : a.role) === role);
}
/** Employee docs → the {email, name} pairs sendLeaveEmails expects. */
function recipientsFromDocs(docs) {
    return docs
        .map((d) => {
        var _a, _b;
        return ({
            email: String((_b = (_a = d.data()) === null || _a === void 0 ? void 0 : _a.email) !== null && _b !== void 0 ? _b : "").trim().toLowerCase(),
            name: employeeNameFromDoc(d),
        });
    })
        .filter((r) => r.email.includes("@"));
}
/** Narrows a leave document to just the fields the email template renders. */
function toLeaveEmailData(leave) {
    return {
        leaveUserName: leave.leaveUserName,
        type: leave.type,
        policyName: leave.policyName,
        duration: leave.duration,
        startDate: leave.startDate,
        endDate: leave.endDate,
        reason: leave.reason,
    };
}
/**
 * One email per recipient so the greeting can be personalised and so no
 * recipient sees the others' addresses. Sends run in parallel and each is
 * independently failure-tolerant — sendResendEmail never throws.
 */
async function sendLeaveEmails(params) {
    const { recipients, subject, leave, actionUrl, type, rejectReason, decidedBy, approvers, tag, } = params;
    if (recipients.length === 0) {
        console.log(`[email ${tag}]: no recipients resolved — skipped`);
        return 0;
    }
    const results = await Promise.all(recipients.map((recipient) => (0, resend_1.sendResendEmail)({
        to: [recipient.email],
        subject,
        html: (0, portal_leave_email_1.renderLeaveEmailHtml)({
            recipientName: recipient.name,
            applicantName: leave.leaveUserName,
            leave: toLeaveEmailData(leave),
            actionUrl,
            type,
            rejectReason,
            decidedBy,
            approvers,
        }),
        tag,
    })));
    return results.filter(Boolean).length;
}
exports.notifyNewLeaveRequest = (0, firestore_1.onDocumentCreated)({ document: "leaves/{leaveId}", region: "asia-southeast1" }, async (event) => {
    var _a;
    const snap = event.data;
    if (!snap)
        return;
    const leave = snap.data();
    if (leave.status !== "pending" || !leave.workLocationUid)
        return;
    const db = admin.firestore();
    // Same resolution the email path uses — one round of role lookups feeds
    // both the push and the email below.
    const approverDocs = await (0, leave_recipient_resolver_1.resolveLeaveDepartmentHeadDocs)(db, leave);
    if (approverDocs.length === 0)
        return;
    const payload = payloadWithBadge({
        title: "🔔 ມີໃບລາພັກໃໝ່!",
        body: `ພະນັກງານ: ${leave.leaveUserName || "ບໍ່ມີຊື່"} ສົ່ງຄຳຂໍລາພັກ`,
        icon: "/apple-icon.png",
        badge: "/SSMI.svg",
        url: "/dashboard/approv",
    }, "leave-new");
    const notified = await sendPushToEmployeeDocs(approverDocs, payload, "leave-new");
    console.log(`[leave-new]: notified ${notified}/${approverDocs.length} approvers for ${event.params.leaveId}`);
    // Touchpoint 1 — email the departmentHead approvers. Runs after the push
    // and never rethrows, so a mail problem cannot affect the request itself.
    const emailed = await sendLeaveEmails({
        recipients: recipientsFromDocs(approverDocs),
        subject: `[ລໍຖ້າອະນຸມັດ] ໃບລາພັກໃໝ່: ${leave.leaveUserName || "ບໍ່ມີຊື່"} (${(_a = leave.duration) !== null && _a !== void 0 ? _a : "?"} ວັນ)`,
        leave,
        actionUrl: portal_leave_email_1.PORTAL_APPROVAL_URL,
        type: "departmentHead",
        tag: "leave-email-new",
    });
    console.log(`[leave-email-new]: emailed ${emailed} approver(s) for ${event.params.leaveId}`);
});
/** Lao name first, English second, address last — matches the push payloads. */
function employeeNameFromDoc(doc) {
    var _a, _b;
    const data = (_a = doc.data()) !== null && _a !== void 0 ? _a : {};
    const lo = [data.firstNameLo, data.lastNameLo].filter(Boolean).join(" ").trim();
    if (lo)
        return lo;
    const en = [data.firstNameEn, data.lastNameEn].filter(Boolean).join(" ").trim();
    return en || String((_b = data.email) !== null && _b !== void 0 ? _b : "");
}
// =========================================================================
// 📧 Touchpoint 2 — the departmentHead slot gets decided
//
// Driven by the Firestore write rather than by the portal's click handler:
// the portal is a static export with no server, so a Resend key placed in
// page.tsx would ship to every browser (and Resend refuses browser origins
// anyway). Watching the document also means the mail fires no matter which
// client made the decision.
// =========================================================================
exports.notifyLeaveDecisionEmail = (0, firestore_1.onDocumentUpdated)({ document: "leaves/{leaveId}", region: "asia-southeast1" }, async (event) => {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k;
    const before = (_b = (_a = event.data) === null || _a === void 0 ? void 0 : _a.before) === null || _b === void 0 ? void 0 : _b.data();
    const after = (_d = (_c = event.data) === null || _c === void 0 ? void 0 : _c.after) === null || _d === void 0 ? void 0 : _d.data();
    if (!before || !after)
        return;
    const db = admin.firestore();
    const leaveId = event.params.leaveId;
    // ── Step 1 cleared → hand the request to HR ──────────────────────────
    // Keyed on the slot rather than on `status`, because the request stays
    // `pending` until the whole chain signs off.
    const dhBefore = (_e = approvalSlot(before, "departmentHead")) === null || _e === void 0 ? void 0 : _e.decision;
    const dhAfter = (_f = approvalSlot(after, "departmentHead")) === null || _f === void 0 ? void 0 : _f.decision;
    if (dhBefore === "pending" && dhAfter === "approved") {
        const hrDocs = await (0, leave_recipient_resolver_1.resolveLeaveHrDocs)(db, after);
        const emailed = await sendLeaveEmails({
            recipients: recipientsFromDocs(hrDocs),
            subject: `[ລໍຖ້າກວດສອບ HR] ໃບລາພັກ: ${after.leaveUserName || "ບໍ່ມີຊື່"} (ຫົວໜ້າພະແນກອະນຸມັດແລ້ວ)`,
            leave: after,
            actionUrl: portal_leave_email_1.ADMIN_LEAVE_URL,
            type: "hr",
            tag: "leave-email-hr",
        });
        console.log(`[leave-email-hr]: emailed ${emailed}/${(0, leave_recipient_resolver_1.emailsFromEmployeeDocs)(hrDocs).length} HR for ${leaveId}`);
    }
    // ── Applicant notices ────────────────────────────────────────────────
    // Driven by `status`, which services/leave-approval.ts recomputes from
    // the whole chain: any rejection anywhere → 'rejected', every slot
    // approved → 'approved'. So these fire for an HR or manager decision
    // too, not only the departmentHead's, and only on the transition — a
    // later write to the same document cannot re-send them.
    const becameApproved = before.status !== "approved" && after.status === "approved";
    const becameRejected = before.status !== "rejected" && after.status === "rejected";
    if (!becameApproved && !becameRejected)
        return;
    const applicant = await (0, leave_recipient_resolver_1.resolveLeaveApplicant)(db, after);
    if (!applicant) {
        console.error(`[leave-email-applicant]: no applicant email resolved for ${leaveId}`);
        return;
    }
    const recipients = [{ email: applicant.email, name: applicant.name }];
    if (becameApproved) {
        const emailed = await sendLeaveEmails({
            recipients,
            subject: `✅ ໃບລາພັກຂອງທ່ານໄດ້ຮັບການອະນຸມັດແລ້ວ (${(_g = after.duration) !== null && _g !== void 0 ? _g : "?"} ວັນ)`,
            leave: after,
            actionUrl: portal_leave_email_1.PORTAL_DASHBOARD_URL,
            type: "approved",
            // The full chain, so the applicant sees every signature.
            approvers: ((_h = after.approvals) !== null && _h !== void 0 ? _h : [])
                .filter((a) => (a === null || a === void 0 ? void 0 : a.decision) === "approved")
                .map((a) => ({ role: a.role, name: a.reviewedBy, at: a.reviewedAt })),
            tag: "leave-email-approved",
        });
        console.log(`[leave-email-approved]: emailed ${emailed} applicant for ${leaveId}`);
        return;
    }
    // Rejected: name the decider. The last rejected slot is the one that
    // ended the chain.
    const rejecter = [...((_j = after.approvals) !== null && _j !== void 0 ? _j : [])]
        .reverse()
        .find((a) => (a === null || a === void 0 ? void 0 : a.decision) === "rejected");
    const emailed = await sendLeaveEmails({
        recipients,
        subject: `❌ ໃບລາພັກຂອງທ່ານບໍ່ໄດ້ຮັບການອະນຸມັດ${(rejecter === null || rejecter === void 0 ? void 0 : rejecter.role) ? ` (${(_k = portal_leave_email_1.APPROVER_ROLE_LABEL[rejecter.role]) !== null && _k !== void 0 ? _k : rejecter.role})` : ""}`,
        leave: after,
        actionUrl: portal_leave_email_1.PORTAL_DASHBOARD_URL,
        type: "rejected",
        rejectReason: after.rejectReason,
        decidedBy: rejecter
            ? { role: rejecter.role, name: rejecter.reviewedBy, at: rejecter.reviewedAt }
            : undefined,
        tag: "leave-email-reject",
    });
    console.log(`[leave-email-reject]: emailed ${emailed} applicant for ${leaveId}`);
});
exports.notifyNewOffsiteRequest = (0, firestore_1.onDocumentCreated)({ document: "workOutside/{requestId}", region: "asia-southeast1" }, async (event) => {
    var _a, _b, _c, _d, _e, _f;
    const snap = event.data;
    if (!snap)
        return;
    const work = snap.data();
    if (work.status !== "pending")
        return;
    const workLocationUid = work.requesterWorkLocationUid ||
        ((_b = (_a = work.requester) === null || _a === void 0 ? void 0 : _a.workLocation) === null || _b === void 0 ? void 0 : _b.uid) ||
        ((_d = (_c = work.requester) === null || _c === void 0 ? void 0 : _c.workLocation) === null || _d === void 0 ? void 0 : _d.uuid) ||
        ((_f = (_e = work.requester) === null || _e === void 0 ? void 0 : _e.workLocation) === null || _f === void 0 ? void 0 : _f.id);
    if (!workLocationUid)
        return;
    const db = admin.firestore();
    const [branchDocs, deptDocs] = await Promise.all([
        resolveApproversForFlag(db, "approveBranch", workLocationUid),
        work.departmentUid
            ? resolveApproversForFlag(db, "approveDepartment", workLocationUid, work.departmentUid)
            : Promise.resolve([]),
    ]);
    const seen = new Set();
    const approverDocs = [];
    for (const d of [...branchDocs, ...deptDocs]) {
        if (d.id === work.createdByUid || seen.has(d.id))
            continue;
        seen.add(d.id);
        approverDocs.push(d);
    }
    if (approverDocs.length === 0)
        return;
    const payload = payloadWithBadge({
        title: "🚗 ມີຄຳຂໍອອກນອກສະຖານທີ່ໃໝ່!",
        body: `ພະນັກງານ: ${work.createdBy || "ບໍ່ມີຊື່"} — ${work.subject || "ບໍ່ລະບຸ"}`,
        icon: "/apple-icon.png",
        badge: "/SSMI.svg",
        url: "/dashboard/approv?tab=offsite",
    }, "offsite-new");
    const notified = await sendPushToEmployeeDocs(approverDocs, payload, "offsite-new");
    console.log(`[offsite-new]: notified ${notified}/${approverDocs.length} approvers for ${event.params.requestId}`);
    // Email the same departmentHead approvers. Runs after the push and never
    // rethrows, so a mail problem cannot affect the request itself.
    const offsite = work;
    const requestNo = offsite.requestNo || event.params.requestId;
    const emailed = await sendOffsiteEmails({
        recipients: recipientsFromDocs(approverDocs),
        subject: `[ລໍຖ້າອະນຸມັດ] ໃບສະເໜີອອກວຽກນອກໃໝ່ ${requestNo}: ${work.createdBy || "ບໍ່ມີຊື່"}`,
        offsite,
        type: "departmentHead",
        // The approval page opens on its leave tab — without ?tab=offsite the
        // approver lands on the wrong queue.
        actionUrl: portal_offsite_email_1.PORTAL_APPROVAL_OFFSITE_URL,
        tag: "offsite-email-new",
    });
    console.log(`[offsite-email-new]: emailed ${emailed} approver(s) for ${event.params.requestId}`);
});
/**
 * One email per recipient — personalised greeting, and nobody sees anyone
 * else's address. Each send is independently failure-tolerant.
 */
async function sendOffsiteEmails(params) {
    const { recipients, subject, offsite, type, actionUrl, rejectReason, decidedBy, approvers, tag, } = params;
    if (recipients.length === 0) {
        console.log(`[email ${tag}]: no recipients resolved — skipped`);
        return 0;
    }
    const results = await Promise.all(recipients.map((recipient) => {
        var _a, _b, _c, _d;
        return (0, resend_1.sendResendEmail)({
            to: [recipient.email],
            subject,
            html: (0, portal_offsite_email_1.renderOffsiteEmailHtml)({
                recipientName: recipient.name,
                offsite: {
                    requestNo: offsite.requestNo,
                    requesterName: ((_a = offsite.requester) === null || _a === void 0 ? void 0 : _a.fullNameLo) ||
                        ((_b = offsite.requester) === null || _b === void 0 ? void 0 : _b.fullNameEn) ||
                        offsite.createdBy,
                    activityTypeName: (_c = offsite.activityType) === null || _c === void 0 ? void 0 : _c.name,
                    subject: offsite.subject,
                    startDate: offsite.startDate,
                    endDate: offsite.endDate,
                    durationDays: offsite.durationDays,
                    teammateCount: (_d = offsite.teammate) === null || _d === void 0 ? void 0 : _d.length,
                },
                actionUrl: actionUrl !== null && actionUrl !== void 0 ? actionUrl : portal_offsite_email_1.PORTAL_REQUEST_OFFSITE_URL,
                type,
                rejectReason,
                decidedBy,
                approvers,
            }),
            tag,
        });
    }));
    return results.filter(Boolean).length;
}
exports.notifyOffsiteDecisionEmail = (0, firestore_1.onDocumentUpdated)({ document: "workOutside/{requestId}", region: "asia-southeast1" }, async (event) => {
    var _a, _b, _c, _d, _e, _f, _g;
    const before = (_b = (_a = event.data) === null || _a === void 0 ? void 0 : _a.before) === null || _b === void 0 ? void 0 : _b.data();
    const after = (_d = (_c = event.data) === null || _c === void 0 ? void 0 : _c.after) === null || _d === void 0 ? void 0 : _d.data();
    if (!before || !after)
        return;
    // Only the transition sends mail — later edits to a decided request must
    // not re-notify anyone.
    const becameApproved = before.status !== "approved" && after.status === "approved";
    const becameRejected = before.status !== "rejected" && after.status === "rejected";
    if (!becameApproved && !becameRejected)
        return;
    const requestId = event.params.requestId;
    const requestNo = after.requestNo || requestId;
    if (becameApproved) {
        const recipients = (0, offsite_recipient_resolver_1.resolveOffsiteTeammateRecipients)(after);
        const emailed = await sendOffsiteEmails({
            recipients,
            subject: `🎉 ໃບສະເໜີອອກວຽກນອກ ${requestNo} ໄດ້ຮັບການອະນຸມັດສົມບູນແລ້ວ`,
            offsite: after,
            type: "approved",
            actionUrl: portal_offsite_email_1.PORTAL_REQUEST_OFFSITE_URL,
            approvers: ((_e = after.approvals) !== null && _e !== void 0 ? _e : [])
                .filter((a) => (a === null || a === void 0 ? void 0 : a.decision) === "approved")
                .map((a) => ({ role: a.role, name: a.reviewedBy, at: a.reviewedAt })),
            tag: "offsite-email-approved",
        });
        console.log(`[offsite-email-approved]: emailed ${emailed}/${recipients.length} teammate(s) for ${requestId}`);
        return;
    }
    // Rejected — requester only. resolveOffsiteTeammateRecipients is
    // deliberately not consulted here.
    const requester = await (0, offsite_recipient_resolver_1.resolveOffsiteRequesterRecipient)(admin.firestore(), after);
    if (!requester) {
        console.error(`[offsite-email-reject]: no requester email resolved for ${requestId}`);
        return;
    }
    const rejecter = [...((_f = after.approvals) !== null && _f !== void 0 ? _f : [])]
        .reverse()
        .find((a) => (a === null || a === void 0 ? void 0 : a.decision) === "rejected");
    const emailed = await sendOffsiteEmails({
        recipients: [requester],
        subject: `❌ ໃບສະເໜີອອກວຽກນອກ ${requestNo} ບໍ່ໄດ້ຮັບການອະນຸມັດ`,
        offsite: after,
        type: "rejected",
        actionUrl: portal_offsite_email_1.PORTAL_REQUEST_OFFSITE_URL,
        rejectReason: (_g = after.rejectReason) !== null && _g !== void 0 ? _g : undefined,
        decidedBy: rejecter
            ? { role: rejecter.role, name: rejecter.reviewedBy, at: rejecter.reviewedAt }
            : undefined,
        tag: "offsite-email-reject",
    });
    console.log(`[offsite-email-reject]: emailed ${emailed} requester for ${requestId}`);
});
// =========================================================================
// 📍 5. CHECK-IN ພ້ອມກວດສອບ Geofence ຢູ່ Server
// =========================================================================
function haversineMeters(lat1, lng1, lat2, lng2) {
    const R = 6371000;
    const dLat = ((lat2 - lat1) * Math.PI) / 180;
    const dLng = ((lng2 - lng1) * Math.PI) / 180;
    const a = Math.sin(dLat / 2) ** 2 +
        Math.cos((lat1 * Math.PI) / 180) *
            Math.cos((lat2 * Math.PI) / 180) *
            Math.sin(dLng / 2) ** 2;
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}
// ~200 km/h ceiling: fast enough to allow any real ground travel between
// shifts (car/bus), slow enough that a location "jump" faster than this is
// almost certainly a spoofed GPS reading rather than real travel.
const IMPLAUSIBLE_SPEED_KMH = 200;
// Mock-location apps often report suspiciously clean accuracy values;
// genuine outdoor phone GPS rarely holds this tight consistently.
const SUSPICIOUSLY_PRECISE_ACCURACY_M = 3;
// How far from the work location's coordinates a check-in is still accepted.
// Authoritative value — the client mirrors it in app/dashboard/attendance/page.tsx
// (OFFICE_RADIUS_METERS); keep the two in sync or the button enables for
// distances the server then rejects.
const OFFICE_RADIUS_METERS = 125;
function timestampFromParts(isoDate, time) {
    return new Date(`${isoDate}T${time}:00+07:00`).getTime();
}
// ບໍ່ມີທາງພິສູດ 100% ວ່າ GPS ຈາກ web browser ແມ່ນຫຼືປອມ (ບໍ່ມີ isMock flag
// ຄືມືຖື native app) — heuristic ພວກນີ້ຈຶ່ງເປັນສັນຍານໃຫ້ admin ກວດຄືນເທົ່ານັ້ນ,
// ບໍ່ throw ແລະ ບໍ່ຢຸດ check-in/check-out ໃດໆ.
function computeLocationFlags(location, accuracy, isOffsite, nowTimestampMs, prior) {
    const flags = [];
    if (!location)
        return flags;
    if (prior) {
        const hoursElapsed = (nowTimestampMs - prior.timestampMs) / (1000 * 60 * 60);
        if (hoursElapsed > 0) {
            const distanceM = haversineMeters(location.lat, location.lng, prior.lat, prior.lng);
            const speedKmh = distanceM / 1000 / hoursElapsed;
            if (speedKmh > IMPLAUSIBLE_SPEED_KMH) {
                flags.push("impossible_travel");
            }
        }
    }
    if (!isOffsite &&
        accuracy != null &&
        accuracy > 0 &&
        accuracy <= SUSPICIOUSLY_PRECISE_ACCURACY_M) {
        flags.push("suspiciously_precise_accuracy");
    }
    return flags;
}
// ຫາຈຸດ location ຫຼ້າສຸດຂອງພະນັກງານກ່ອນວັນນີ້ (ຍ້ອນຫຼັງສູງສຸດ 5 record ເຜື່ອວັນ
// ຫຼ້າສຸດບໍ່ມີ location, ເຊັ່ນ: ວັນລາພັກ) — ໃຊ້ເປັນ "prior point" ສຳລັບກວດ
// impossible-travel ຕອນ check-in. ບໍ່ throw ຈັກເທື່ອ: index/query fail ກໍ່ພຽງແຕ່
// ຂ້າມ heuristic ນີ້ໄປ ບໍ່ໃຫ້ກະທົບ check-in.
async function getPriorLocationPoint(userUuid, beforeIsoDate) {
    var _a;
    try {
        const snap = await admin
            .firestore()
            .collection("attendance")
            .where("userUuid", "==", userUuid)
            .where("dateKey", "<", beforeIsoDate)
            .orderBy("dateKey", "desc")
            .limit(5)
            .get();
        for (const doc of snap.docs) {
            const d = doc.data();
            const dateKey = d.dateKey;
            if (!dateKey)
                continue;
            const loc = ((_a = d.checkOutLocation) !== null && _a !== void 0 ? _a : d.checkInLocation);
            const time = (d.checkOutLocation ? d.checkOutTime : d.checkInTime);
            if ((loc === null || loc === void 0 ? void 0 : loc.lat) != null && (loc === null || loc === void 0 ? void 0 : loc.lng) != null && time) {
                return {
                    lat: loc.lat,
                    lng: loc.lng,
                    timestampMs: timestampFromParts(dateKey, time),
                };
            }
        }
        return null;
    }
    catch (err) {
        console.warn("[locationFlags] getPriorLocationPoint failed", err);
        return null;
    }
}
// ຂຽນເຂົ້າ auditLogs ໂດຍກົງ (admin SDK, ບໍ່ຜ່ານ callable logAuditEvent — ຢູ່ໃນ
// Cloud Function ນີ້ຢູ່ແລ້ວ) ດ້ວຍ shape ດຽວກັນກັບ entry ຂອງ logAuditEvent (ເບິ່ງ
// section 7 ຂ້າງລຸ່ມ), ສະເພາະຕອນ check-in/out ຖືກ flag ວ່າສົງໄສເທົ່ານັ້ນ — ບໍ່ໃຫ້
// auditLogs ເຕັມໄປດ້ວຍ record ປົກກະຕິທຸກມື້. ບໍ່ throw: fail ໃນນີ້ບໍ່ໃຫ້ກະທົບ check-in/out.
async function logLocationFlagAudit(params) {
    var _a;
    try {
        await admin
            .firestore()
            .collection("auditLogs")
            .add(Object.assign(Object.assign(Object.assign({ systemType: "portal", action: params.action, actorUid: params.actorUid, actorName: (_a = params.actorName) !== null && _a !== void 0 ? _a : "", actorRoleUuid: "", targetType: "attendance", targetId: params.targetId, before: {}, after: params.after, status: "SUCCESS" }, (params.ipAddress != null ? { ipAddress: params.ipAddress } : {})), (params.userAgent != null ? { userAgent: params.userAgent } : {})), { createdAt: new Date().toISOString() }));
    }
    catch (err) {
        console.warn("[locationFlags] failed to write auditLogs entry", err);
    }
}
// ອອກວຽກກ່ອນເວລາເລີກ (checkOutAt ຂອງກໍລະນີນັ້ນ ໃນ adminSettings/attendanceTimes) ຕ້ອງປ້ອນ
// ເຫດຜົນຢ່າງໜ້ອຍ 30 ຕົວອັກສອນ.
//
// Enforced here, not in the browser, for the same reason check-in status is
// (CLAUDE.md): the client can be edited or its clock changed. The dialog in
// app/dashboard/attendance/page.tsx is a convenience; this is the rule.
const EARLY_CHECKOUT_REASON_MIN_CHARS = 30;
// ແມ່ບ້ານ (roles/{rolesUid}.role.housekeeper) ເລີກວຽກບໍ່ເກີນ 16:30: ອອກ >= ເວລານັ້ນຄືອອກຕາມເວລາ,
// ກ່ອນນັ້ນຕ້ອງມີເຫດຜົນ ແລະ ຖືກ mark earlyCheckOut. ບໍ່ມີໃນໜ້າຕັ້ງຄ່າ admin.
// ຕ້ອງກົງກັບ HOUSEKEEPER_CHECKOUT_CUTOFF_MINUTES ໃນ app/dashboard/attendance/page.tsx
const HOUSEKEEPER_EARLY_CHECKOUT_BEFORE_MINUTES = 16 * 60 + 30;
// ອ່ານ rolesUid ຈາກ employees/{uid} — firestore.rules ຫ້າມ self-update rolesUid ຈຶ່ງປອມບໍ່ໄດ້
// (ຄືກັບການກວດ loginAdmin). ອ່ານບໍ່ໄດ້ → ຖືວ່າບໍ່ມີ flag ໃດ (ເວລາເລີກ 17:00 ຄືຄົນທົ່ວໄປ)
//   housekeeper — ເລີກ 16:30
//   CLive       — ບໍ່ມີເວລາເລີກ: ອອກຕອນໃດກໍໄດ້ ບໍ່ຕ້ອງປ້ອນເຫດຜົນ
async function getCheckOutRoleFlags(uid) {
    var _a, _b;
    try {
        const db = admin.firestore();
        const empDoc = await db.collection("employees").doc(uid).get();
        const rolesUid = (_a = empDoc.data()) === null || _a === void 0 ? void 0 : _a.rolesUid;
        if (!rolesUid)
            return { housekeeper: false, cLive: false };
        const roleDoc = await db.collection("roles").doc(rolesUid).get();
        const role = (_b = roleDoc.data()) === null || _b === void 0 ? void 0 : _b.role;
        return {
            housekeeper: (role === null || role === void 0 ? void 0 : role.housekeeper) === true,
            cLive: (role === null || role === void 0 ? void 0 : role.CLive) === true,
        };
    }
    catch (err) {
        console.warn(`[checkOut] failed to resolve role flags for ${uid}`, err);
        return { housekeeper: false, cLive: false };
    }
}
// ລາພັກທີ່ອະນຸມັດແລ້ວ ຄຸ້ມຕອນບ່າຍຂອງ isoDate ບໍ່. ຄິດແບບດຽວກັບ computeDayCoverage
// ໃນ services/leaves.ts (ຝັ່ງ client). ອ່ານບໍ່ໄດ້ → false (ເລີກຕາມເວລາປົກກະຕິ).
async function hasAfternoonLeaveOn(userUuid, isoDate) {
    try {
        const snapshot = await admin
            .firestore()
            .collection("leaves")
            .where("leaveUserUuid", "==", userUuid)
            .where("status", "==", "approved")
            .get();
        return snapshot.docs.some((d) => {
            var _a, _b, _c;
            const leave = d.data();
            const startDate = (_a = leave.startDate) !== null && _a !== void 0 ? _a : "";
            const endDate = (_b = leave.endDate) !== null && _b !== void 0 ? _b : "";
            // ຮັກສາ 'monning' ໄວ້ເພື່ອ compatibility ກັບຂໍ້ມູນເກົ່າ
            const rawEnd = ((_c = leave.endPeriod) !== null && _c !== void 0 ? _c : "afternoon").toLowerCase();
            const endPeriod = rawEnd === "monning" ? "morning" : rawEnd;
            if (!startDate || !endDate || isoDate < startDate || isoDate > endDate)
                return false;
            // ວັນທຳອິດ ຫຼື ວັນກາງ ຂອງການລາຫຼາຍມື້ — ບ່າຍຄຸ້ມສະເໝີ
            if (isoDate < endDate)
                return true;
            // ວັນສຸດທ້າຍ (ຫຼື ລາມື້ດຽວ) — ບ່າຍຂຶ້ນກັບ endPeriod
            return endPeriod === "afternoon";
        });
    }
    catch (err) {
        console.warn(`[checkOut] failed to resolve afternoon leave for ${userUuid}`, err);
        return false;
    }
}
// App Check shadow-mode logging — NOT enforced yet. Client scaffold: lib/firebase.ts.
// Lets us measure real-world token coverage in Cloud Logging before flipping
// `enforceAppCheck: true` on recordCheckIn/recordCheckOut, which would otherwise lock
// out every user immediately if the client-side provider isn't fully rolled out.
function logAppCheckShadow(app, fnName) {
    if (!app) {
        console.warn(`[AppCheck shadow] ${fnName}: request missing a valid App Check token`);
    }
}
// ກັນ "ຢືມເຄື່ອງກັນ punch" — ອຸປະກອນດຽວກັນຫ້າມໃຊ້ check-in/check-out ໃຫ້ຫຼາຍກວ່າ
// ໜຶ່ງບັນຊີ ໃນມື້ດຽວກັນ. ບໍ່ block ບັນຊີດຽວກັນທີ່ໃຊ້ເຄື່ອງດຽວກັນຊ້ຳ (handle ຢູ່ແລ້ວ
// ທາງ client ດ້ວຍ merge write).
//
// ONLY deviceLocalId blocks. It is a random UUID per browser profile
// (lib/device.ts), so a match is a real match.
//
// deviceFingerprint is recorded and cross-checked but NEVER blocks. The
// free-tier FingerprintJS visitorId is derived from model-level signals — GPU,
// font set, screen metrics — so two different handsets of the same model and
// browser routinely produce the same id. Chrome's User-Agent Reduction (every
// Android reports model "K") and Safari's anti-fingerprinting defences both push
// entropy down further. Blocking on it meant punishing whichever employee
// happened to punch second, which is exactly what happened on 2026-09-23: two
// unrelated employees on separate Android phones, different localIds and
// different ISPs, sharing one visitorId.
//
// The trade-off is accepted deliberately: someone who clears site data gets a
// fresh localId and is not caught. That was already true for every iOS user
// before this change, since the fingerprint was skipped there anyway.
async function assertDeviceNotUsedByOtherAccount(isoDate, userUuid, deviceLocalId, deviceFingerprint, field, errorMessage, 
// OT punches are checked against their own collection, not normal attendance
collectionName = "attendance") {
    if (!deviceLocalId && !deviceFingerprint)
        return;
    const attendance = admin.firestore().collection(collectionName);
    const sameDay = (signal, value) => attendance
        .where("dateKey", "==", isoDate)
        .where(signal, "==", value)
        .get();
    const [localIdSnap, fingerprintSnap] = await Promise.all([
        deviceLocalId ? sameDay("deviceLocalId", deviceLocalId) : null,
        deviceFingerprint ? sameDay("deviceFingerprint", deviceFingerprint) : null,
    ]);
    const otherAccounts = (snap) => {
        var _a;
        return ((_a = snap === null || snap === void 0 ? void 0 : snap.docs) !== null && _a !== void 0 ? _a : []).filter((doc) => doc.data().userUuid !== userUuid && doc.data()[field]);
    };
    // Log-only: surfaces suspected sharing in Cloud Logging without denying the
    // punch. Deliberately logged even when it is almost certainly a collision —
    // the models are printed so a human can judge.
    for (const doc of otherAccounts(fingerprintSnap)) {
        console.warn(`[device] fingerprint match (NOT blocking) on ${isoDate}: ` +
            `${userUuid} vs ${doc.id} — ${field}`);
    }
    const conflict = otherAccounts(localIdSnap)[0];
    if (conflict) {
        console.warn(`[device] blocking ${field} for ${userUuid} on ${isoDate}: ` +
            `deviceLocalId matches ${conflict.id}`);
        throw new https_1.HttpsError("failed-precondition", errorMessage);
    }
}
const ALREADY_CHECKED_IN_MESSAGE = "ທ່ານ Check-In ມື້ນີ້ແລ້ວ";
// ອອກວຽກນອກ check-in/out ໄດ້ສະເພາະຄົນທີ່ມີຊື່ໃນຄຳຂໍ workOutside ທີ່ອະນຸມັດຄົບແລ້ວ
// ແລະ ກວມມື້ນີ້ (ຍົກເວັ້ນ overtime ເຊິ່ງມີ attendanceOT ຂອງມັນເອງ)
async function assertHasTodayOffsiteRequest(uid, isoDate) {
    const col = admin.firestore().collection("workOutside");
    const [byIds, byUids, byCreator] = await Promise.all([
        col.where("participantIds", "array-contains", uid).get(),
        col.where("participantUids", "array-contains", uid).get(),
        col.where("createdByUid", "==", uid).get(),
    ]);
    const requests = [...byIds.docs, ...byUids.docs, ...byCreator.docs].map((d) => d.data());
    if (!(0, offsite_today_1.pickTodayOffsiteRequest)(requests, uid, isoDate)) {
        throw new https_1.HttpsError("failed-precondition", offsite_today_1.NO_OFFSITE_REQUEST_MESSAGE, {
            code: offsite_today_1.NO_OFFSITE_REQUEST_CODE,
        });
    }
}
// ຄົນລາອອກແລ້ວ ຫ້າມບັນທຶກເວລາ — employees doc id = auth uid = userUuid (ເບິ່ງ attendance-auth.ts)
// fallback query ດ້ວຍ field uuid (ຄືກັບ geofence) ສຳລັບ doc ເກົ່າທີ່ doc id ≠ uuid
async function assertActiveForAttendance(userUuid) {
    var _a;
    const employees = admin.firestore().collection("employees");
    let data = (await employees.doc(userUuid).get()).data();
    if (!data) {
        const q = await employees.where("uuid", "==", userUuid).limit(1).get();
        data = (_a = q.docs[0]) === null || _a === void 0 ? void 0 : _a.data();
    }
    (0, attendance_auth_1.assertEmployeeCanAttend)(data);
}
exports.recordCheckIn = (0, https_1.onCall)(
// NOT enforced yet — see logAppCheckShadow. Flip to `enforceAppCheck: true` once
// Cloud Logging shows consistent coverage (client scaffold: lib/firebase.ts).
{ region: "asia-southeast1", cors: callableCorsOrigins, invoker: "public" }, async (request) => {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j;
    if (!request.auth) {
        throw new https_1.HttpsError("unauthenticated", "Must be signed in");
    }
    logAppCheckShadow(request.app, "recordCheckIn");
    const data = request.data;
    // ກັນ user ໜຶ່ງ check-in ແທນ user ອື່ນ ແລະ ບັນຊີ Auth ທີ່ uid ≠ doc id ພະນັກງານ —
    // userUuid ຕ້ອງ === auth uid (data.uid ບໍ່ໃຊ້ອີກ)
    (0, attendance_auth_1.assertCallerOwnsAttendance)(request.auth.uid, data.userUuid, "check in");
    await assertActiveForAttendance(data.userUuid);
    // ເວລາຈາກ server — client ບໍ່ສາມາດປ່ຽນເວລາ check-in ຫຼື status ໄດ້
    const { date, isoDate, checkTime } = getVientianeParts();
    const [hourStr, minuteStr] = checkTime.split(":");
    // Check-in ໄດ້ຄັ້ງດຽວຕໍ່ມື້ — ການເອີ້ນຊ້ຳ (ກົດຊ້ຳ, ອີກແທັບ/ອຸປະກອນ, ກົດຕອນ history
    // ຍັງໂຫຼດບໍ່ແລ້ວ) ເຄີຍຂຽນທັບ checkInTime/status ເດີມ (08:15 → 08:16, ຫຼື → not_check_in)
    const attendanceId = `${data.userUuid}_${date}`;
    const attendanceRef = admin
        .firestore()
        .collection("attendance")
        .doc(attendanceId);
    if ((_a = (await attendanceRef.get()).data()) === null || _a === void 0 ? void 0 : _a.checkInTime) {
        throw new https_1.HttpsError("already-exists", ALREADY_CHECKED_IN_MESSAGE);
    }
    if (data.isOffsite) {
        await assertHasTodayOffsiteRequest(data.userUuid, isoDate);
    }
    // ກວດ leave — ຖ້າລາພັກທັງໝົດ ໃຫ້ block; ຖ້າລາພັກເຄິ່ງເຊົ້າ ໃຊ້ threshold ຊ້ານານຂຶ້ນ
    const dayLeaveStatus = await getDayLeaveStatus(data.userUuid, isoDate);
    if (dayLeaveStatus === "blocked") {
        throw new https_1.HttpsError("failed-precondition", "ທ່ານມີວັນລາພັກທີ່ໄດ້ຮັບອະນຸມັດໃນວັນນີ້ ບໍ່ສາມາດ Check-In ໄດ້");
    }
    // ກັນອຸປະກອນດຽວກັນ check-in ແທນຫຼາຍບັນຊີ (ຢືມມືຖືກັນ punch)
    const checkInUserAgent = request.rawRequest.headers["user-agent"];
    await assertDeviceNotUsedByOtherAccount(isoDate, data.userUuid, data.deviceLocalId, data.deviceFingerprint, "checkInTime", "ອຸປະກອນນີ້ຖືກໃຊ້ Check-In ມື້ນີ້ແລ້ວດ້ວຍບັນຊີອື່ນ ❌");
    // ນະໂຍບາຍພິເສດ — ເວລາ server ເທົ່ານັ້ນ. custom ໃນຊ່ວງເລືອກ ແຕ່ບໍ່ມີ policyChoice →
    // ປະຕິເສດ ໃຫ້ client ເປີດ popup ເລືອກແລ້ວສົ່ງໃໝ່ (ໂມງ client ອາດຕ່າງຈາກ server)
    const [specialPolicy, attendanceTimes] = await Promise.all([
        getTodaySpecialPolicy(data.userUuid, isoDate),
        getAttendanceTimes(),
    ]);
    const clientChoice = data.policyChoice === "morning" || data.policyChoice === "evening"
        ? data.policyChoice
        : undefined;
    const checkInResult = (0, special_policy_1.resolveCheckIn)(toMinuteOfDay(parseInt(hourStr, 10), parseInt(minuteStr, 10)), checkInBaseCase(dayLeaveStatus, data.isOffsite), specialPolicy, clientChoice, attendanceTimes);
    if (checkInResult.needsChoice) {
        throw new https_1.HttpsError("failed-precondition", "ກະລຸນາເລືອກວິທີໃຊ້ນະໂຍບາຍພິເສດມື້ນີ້", {
            code: "policy-choice-required",
            lateUntil: (specialPolicy === null || specialPolicy === void 0 ? void 0 : specialPolicy.lateUntilMin) != null
                ? (0, special_policy_1.minutesToHhmm)(specialPolicy.lateUntilMin)
                : null,
            leaveFrom: (specialPolicy === null || specialPolicy === void 0 ? void 0 : specialPolicy.leaveFromMin) != null
                ? (0, special_policy_1.minutesToHhmm)(specialPolicy.leaveFromMin)
                : null,
        });
    }
    const status = checkInResult.status;
    const policyChoice = checkInResult.policyChoice;
    // ກວດ Geofence — ດຶງ coordinates ຫ້ອງການຈາກ Firestore (client ປອມບໍ່ໄດ້)
    if (!data.isOffsite && data.location != null) {
        const empSnap = await admin
            .firestore()
            .collection("employees")
            .where("uuid", "==", data.userUuid)
            .limit(1)
            .get();
        if (!empSnap.empty) {
            const workLocationUid = (_c = (_b = empSnap.docs[0].data()) === null || _b === void 0 ? void 0 : _b.workLocation) === null || _c === void 0 ? void 0 : _c.uid;
            if (workLocationUid) {
                const locDoc = await admin
                    .firestore()
                    .collection("workLocations")
                    .doc(workLocationUid)
                    .get();
                const locData = locDoc.data();
                if ((locData === null || locData === void 0 ? void 0 : locData.lat) != null && (locData === null || locData === void 0 ? void 0 : locData.lng) != null) {
                    const dist = Math.round(haversineMeters(data.location.lat, data.location.lng, locData.lat, locData.lng));
                    if (dist > OFFICE_RADIUS_METERS) {
                        throw new https_1.HttpsError("failed-precondition", `ທ່ານຢູ່ຫ່າງຈາກຫ້ອງການ ${dist} ແມັດ. ຕ້ອງຢູ່ພາຍໃນ ${OFFICE_RADIUS_METERS} ແມັດ.`);
                    }
                }
            }
        }
    }
    const checkInForwardedFor = request.rawRequest.headers["x-forwarded-for"];
    const checkInIp = (_f = (_e = (_d = (Array.isArray(checkInForwardedFor)
        ? checkInForwardedFor[0]
        : checkInForwardedFor)) === null || _d === void 0 ? void 0 : _d.split(",")[0]) === null || _e === void 0 ? void 0 : _e.trim()) !== null && _f !== void 0 ? _f : request.rawRequest.ip;
    const priorLocationPoint = data.location
        ? await getPriorLocationPoint(data.userUuid, isoDate)
        : null;
    const locationFlags = computeLocationFlags(data.location, data.accuracy, data.isOffsite, timestampFromParts(isoDate, checkTime), priorLocationPoint);
    // ກວດຊ້ຳໃນ transaction — ສອງ request ທີ່ຜ່ານການກວດຂ້າງເທິງພ້ອມກັນ ຈະມີອັນດຽວທີ່ຂຽນໄດ້
    await admin.firestore().runTransaction(async (tx) => {
        var _a, _b;
        if ((_a = (await tx.get(attendanceRef)).data()) === null || _a === void 0 ? void 0 : _a.checkInTime) {
            throw new https_1.HttpsError("already-exists", ALREADY_CHECKED_IN_MESSAGE);
        }
        tx.set(attendanceRef, Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign({ _id: attendanceId, uid: data.userUuid, userUuid: data.userUuid, date, dateKey: isoDate, checkInTime: checkTime, status }, (dayLeaveStatus === "morning_leave"
            ? { morningLeaveDay: true }
            : {})), policyAttendanceFields(specialPolicy, policyChoice)), (data.location
            ? {
                checkInLocation: {
                    lat: data.location.lat,
                    lng: data.location.lng,
                },
            }
            : {})), (data.fullNameEn != null ? { fullNameEn: data.fullNameEn } : {})), (data.fullNameLo != null ? { fullNameLo: data.fullNameLo } : {})), (data.jobTitle != null ? { jobTitle: data.jobTitle } : {})), (data.employeeImage != null
            ? { employeeImage: data.employeeImage }
            : {})), (data.note != null ? { note: data.note } : {})), (data.department ? { department: data.department } : {})), (data.workLocation ? { workLocation: data.workLocation } : {})), (data.checkInImageURL
            ? { checkInImageURL: data.checkInImageURL }
            : {})), (data.isOffsite ? { isOffsite: true } : {})), (data.deviceLocalId ? { deviceLocalId: data.deviceLocalId } : {})), (data.deviceFingerprint
            ? { deviceFingerprint: data.deviceFingerprint }
            : {})), (data.deviceModel ? { deviceModel: data.deviceModel } : {})), (data.accuracy != null ? { checkInAccuracy: data.accuracy } : {})), (checkInIp ? { checkInIp } : {})), (checkInUserAgent ? { checkInUserAgent } : {})), (locationFlags.length > 0
            ? { checkInLocationFlags: locationFlags }
            : {})), { updatedAt: new Date().toISOString(), updatedBy: (_b = data.updatedBy) !== null && _b !== void 0 ? _b : data.userUuid }), { merge: true });
    });
    if (locationFlags.length > 0) {
        await logLocationFlagAudit({
            action: "attendance.checkIn.locationFlag",
            actorUid: request.auth.uid,
            actorName: data.fullNameLo || data.fullNameEn,
            targetId: attendanceId,
            after: {
                locationFlags,
                location: (_g = data.location) !== null && _g !== void 0 ? _g : null,
                accuracy: (_h = data.accuracy) !== null && _h !== void 0 ? _h : null,
                isOffsite: (_j = data.isOffsite) !== null && _j !== void 0 ? _j : false,
            },
            ipAddress: checkInIp,
            userAgent: checkInUserAgent,
        });
    }
    return Object.assign({ attendanceId,
        date,
        isoDate,
        checkTime,
        status }, (policyChoice ? { policyChoice } : {}));
});
// =========================================================================
// 🚪 6. CHECK-OUT ດ້ວຍເວລາ Server
// =========================================================================
exports.recordCheckOut = (0, https_1.onCall)(
// NOT enforced yet — see logAppCheckShadow. Flip to `enforceAppCheck: true` once
// Cloud Logging shows consistent coverage (client scaffold: lib/firebase.ts).
{ region: "asia-southeast1", cors: callableCorsOrigins, invoker: "public" }, async (request) => {
    var _a, _b, _c, _d, _e, _f, _g;
    if (!request.auth) {
        throw new https_1.HttpsError("unauthenticated", "Must be signed in");
    }
    logAppCheckShadow(request.app, "recordCheckOut");
    const data = request.data;
    // ກັນ user ໜຶ່ງ check-out ແທນ user ອື່ນ ແລະ ບັນຊີ Auth ທີ່ uid ≠ doc id ພະນັກງານ
    (0, attendance_auth_1.assertCallerOwnsAttendance)(request.auth.uid, data.userUuid, "check out");
    await assertActiveForAttendance(data.userUuid);
    const { date, isoDate, checkTime } = getVientianeParts();
    const attendanceId = `${data.userUuid}_${date}`;
    // ມື້ສຸດທ້າຍຂອງແບບສອບຖາມບັງຄັບຕອບ ທີ່ຍັງບໍ່ໄດ້ສົ່ງ → ຕ້ອງຕອບກ່ອນຈຶ່ງ Check-out ໄດ້
    await assertNoPendingMandatoryForm(data.userUuid, isoDate);
    // ອອກກ່ອນ 17:00 ຕ້ອງມີເຫດຜົນ. ເວລາມາຈາກ server ບໍ່ແມ່ນໂມງໃນມືຖື.
    const [checkOutHour, checkOutMinute] = checkTime.split(":").map(Number);
    const checkOutMinuteOfDay = checkOutHour * 60 + checkOutMinute;
    // ອ່ານ attendance ມື້ນີ້ — policyChoice (ເວລາເລີກຂອງ custom) ແລະ checkInTime (workHours)
    const attendanceRef = admin
        .firestore()
        .collection("attendance")
        .doc(attendanceId);
    const existingData = (await attendanceRef.get()).data();
    if ((existingData === null || existingData === void 0 ? void 0 : existingData.isOffsite) === true) {
        await assertHasTodayOffsiteRequest(data.userUuid, isoDate);
    }
    // ອ່ານ role / ລາພັກ / ນະໂຍບາຍພິເສດ ສະເພາະເມື່ອກ່ອນເວລາເລີກທີ່ຊ້າສຸດຂອງທຸກກໍລະນີ — ຫຼັງນັ້ນ
    // ທຸກຄົນອອກຕາມເວລາ (leaveFrom ຂອງນະໂຍບາຍມີແຕ່ເລື່ອນເວລາເລີກໃຫ້ໄວຂຶ້ນ)
    const attendanceTimes = await getAttendanceTimes();
    const latestCheckOutAt = Math.max(...Object.values(attendanceTimes).map((row) => row.checkOutAt));
    let cutoffMinutes = attendanceTimes.normal.checkOutAt;
    let isEarlyCheckOut = false;
    if (checkOutMinuteOfDay < latestCheckOutAt) {
        const [roleFlags, afternoonLeave, specialPolicy] = await Promise.all([
            getCheckOutRoleFlags(data.userUuid),
            hasAfternoonLeaveOn(data.userUuid, isoDate),
            getTodaySpecialPolicy(data.userUuid, isoDate),
        ]);
        // ເວລາເລີກຕາມກໍລະນີທີ່ບັນທຶກຕອນ check-in (morningLeaveDay / isOffsite)
        const caseCheckOutAt = attendanceTimes[(existingData === null || existingData === void 0 ? void 0 : existingData.morningLeaveDay) === true
            ? "morningLeave"
            : (existingData === null || existingData === void 0 ? void 0 : existingData.isOffsite) === true
                ? "offsite"
                : "normal"].checkOutAt;
        // CLive ອອກຕອນໃດກໍໄດ້ — ບໍ່ເຄີຍຖືວ່າອອກກ່ອນເວລາ (null = ບໍ່ມີເວລາເລີກ)
        const baseCutoff = roleFlags.cLive
            ? null
            : afternoonLeave
                ? attendanceTimes.afternoonLeave.checkOutAt
                : roleFlags.housekeeper
                    ? Math.min(caseCheckOutAt, HOUSEKEEPER_EARLY_CHECKOUT_BEFORE_MINUTES)
                    : caseCheckOutAt;
        const storedChoice = existingData === null || existingData === void 0 ? void 0 : existingData.policyChoice;
        const cutoff = (0, special_policy_1.resolveCheckOutCutoff)(baseCutoff, specialPolicy, storedChoice === "morning" || storedChoice === "evening"
            ? storedChoice
            : undefined);
        if (cutoff != null) {
            cutoffMinutes = cutoff;
            isEarlyCheckOut = checkOutMinuteOfDay < cutoff;
        }
    }
    const earlyCheckOutReason = ((_a = data.earlyCheckOutReason) !== null && _a !== void 0 ? _a : "").trim();
    if (isEarlyCheckOut &&
        earlyCheckOutReason.length < EARLY_CHECKOUT_REASON_MIN_CHARS) {
        const cutoffLabel = `${Math.floor(cutoffMinutes / 60)}:${String(cutoffMinutes % 60).padStart(2, "0")}`;
        throw new https_1.HttpsError("invalid-argument", `ອອກວຽກກ່ອນ ${cutoffLabel} ຕ້ອງປ້ອນເຫດຜົນ ` +
            `ຢ່າງໜ້ອຍ ${EARLY_CHECKOUT_REASON_MIN_CHARS} ຕົວອັກສອນ ❌`);
    }
    // ນາທີທີ່ອອກກ່ອນເວລາ (ນັບຈາກເວລາເລີກຂອງຄົນນັ້ນ) — ໃຫ້ HR ຈັດລຳດັບໄດ້ໂດຍບໍ່ຕ້ອງຄຳນວນຄືນ
    const earlyCheckOutMinutes = isEarlyCheckOut
        ? cutoffMinutes - checkOutMinuteOfDay
        : 0;
    // ກັນອຸປະກອນດຽວກັນ check-out ແທນຫຼາຍບັນຊີ (ຢືມມືຖືກັນ punch)
    const checkOutUserAgent = request.rawRequest.headers["user-agent"];
    await assertDeviceNotUsedByOtherAccount(isoDate, data.userUuid, data.deviceLocalId, data.deviceFingerprint, "checkOutTime", "ອຸປະກອນນີ້ຖືກໃຊ້ Check-Out ມື້ນີ້ແລ້ວດ້ວຍບັນຊີອື່ນ ❌");
    // checkInTime ທີ່ມີຢູ່ (ອ່ານໄວ້ຂ້າງເທິງ) ໃຊ້ຄຳນວນ workHours
    const checkInTime = existingData === null || existingData === void 0 ? void 0 : existingData.checkInTime;
    let workHours = 0;
    if (checkInTime) {
        const [inH, inM] = checkInTime.split(":").map(Number);
        const [outH, outM] = checkTime.split(":").map(Number);
        const diffMinutes = outH * 60 + outM - (inH * 60 + inM);
        workHours =
            diffMinutes > 0 ? Math.round((diffMinutes / 60) * 10) / 10 : 0;
    }
    const checkOutForwardedFor = request.rawRequest.headers["x-forwarded-for"];
    const checkOutIp = (_d = (_c = (_b = (Array.isArray(checkOutForwardedFor)
        ? checkOutForwardedFor[0]
        : checkOutForwardedFor)) === null || _b === void 0 ? void 0 : _b.split(",")[0]) === null || _c === void 0 ? void 0 : _c.trim()) !== null && _d !== void 0 ? _d : request.rawRequest.ip;
    // "prior point" ຂອງ checkout ຄື checkIn ຂອງມື້ດຽວກັນ (doc ດຽວກັນ, ບໍ່ຕ້ອງ query ເພີ່ມ)
    const checkInLoc = existingData === null || existingData === void 0 ? void 0 : existingData.checkInLocation;
    const priorLocationPoint = (checkInLoc === null || checkInLoc === void 0 ? void 0 : checkInLoc.lat) != null && (checkInLoc === null || checkInLoc === void 0 ? void 0 : checkInLoc.lng) != null && checkInTime
        ? {
            lat: checkInLoc.lat,
            lng: checkInLoc.lng,
            timestampMs: timestampFromParts(isoDate, checkInTime),
        }
        : null;
    const locationFlags = computeLocationFlags(data.location, data.accuracy, existingData === null || existingData === void 0 ? void 0 : existingData.isOffsite, timestampFromParts(isoDate, checkTime), priorLocationPoint);
    await attendanceRef.set(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign({ checkOutTime: checkTime, workHours }, (data.fullNameEn != null ? { fullNameEn: data.fullNameEn } : {})), (data.fullNameLo != null ? { fullNameLo: data.fullNameLo } : {})), (data.jobTitle != null ? { jobTitle: data.jobTitle } : {})), (data.employeeImage != null
        ? { employeeImage: data.employeeImage }
        : {})), (data.department ? { department: data.department } : {})), (data.workLocation ? { workLocation: data.workLocation } : {})), (data.checkOutImageURL
        ? { checkOutImageURL: data.checkOutImageURL }
        : {})), (data.location
        ? {
            checkOutLocation: {
                lat: data.location.lat,
                lng: data.location.lng,
            },
        }
        : {})), (data.deviceLocalId ? { deviceLocalId: data.deviceLocalId } : {})), (data.deviceFingerprint
        ? { deviceFingerprint: data.deviceFingerprint }
        : {})), (data.deviceModel ? { deviceModel: data.deviceModel } : {})), (isEarlyCheckOut
        ? {
            earlyCheckOut: true,
            earlyCheckOutReason,
            earlyCheckOutMinutes,
        }
        : {})), (data.accuracy != null ? { checkOutAccuracy: data.accuracy } : {})), (checkOutIp ? { checkOutIp } : {})), (checkOutUserAgent ? { checkOutUserAgent } : {})), (locationFlags.length > 0
        ? { checkOutLocationFlags: locationFlags }
        : {})), { updatedAt: new Date().toISOString(), updatedBy: data.userUuid }), { merge: true });
    if (locationFlags.length > 0) {
        await logLocationFlagAudit({
            action: "attendance.checkOut.locationFlag",
            actorUid: request.auth.uid,
            actorName: data.fullNameLo || data.fullNameEn,
            targetId: attendanceId,
            after: {
                locationFlags,
                location: (_e = data.location) !== null && _e !== void 0 ? _e : null,
                accuracy: (_f = data.accuracy) !== null && _f !== void 0 ? _f : null,
                isOffsite: (_g = existingData === null || existingData === void 0 ? void 0 : existingData.isOffsite) !== null && _g !== void 0 ? _g : false,
            },
            ipAddress: checkOutIp,
            userAgent: checkOutUserAgent,
        });
    }
    return { attendanceId, checkOutTime: checkTime, workHours };
});
function requireOTEvidence(data) {
    if (!data.imageURL) {
        throw new https_1.HttpsError("invalid-argument", "ກະລຸນາຖ່າຍຮູບກ່ອນ Check-In/Out OT");
    }
    if (!data.location || typeof data.location.lat !== "number" || typeof data.location.lng !== "number") {
        throw new https_1.HttpsError("invalid-argument", "ບໍ່ມີຂໍ້ມູນ GPS — ກະລຸນາເປີດຕຳແໜ່ງ ແລ້ວລອງໃໝ່");
    }
    return { lat: data.location.lat, lng: data.location.lng };
}
function requestIp(rawRequest) {
    var _a, _b;
    const forwarded = rawRequest.headers["x-forwarded-for"];
    const first = Array.isArray(forwarded) ? forwarded[0] : forwarded;
    return (_b = (typeof first === "string" ? (_a = first.split(",")[0]) === null || _a === void 0 ? void 0 : _a.trim() : undefined)) !== null && _b !== void 0 ? _b : rawRequest.ip;
}
async function findTodayOTRequest(uid, isoDate) {
    // participantIds holds bare uids on OT docs (the form writes them that way);
    // pickTodayOTRequest then narrows to approved OT covering today, teammates only.
    const snap = await admin
        .firestore()
        .collection("workOutside")
        .where("participantIds", "array-contains", uid)
        .get();
    const requests = snap.docs.map((d) => (Object.assign({ id: d.id }, d.data())));
    return (0, attendance_ot_1.pickTodayOTRequest)(requests, uid, isoDate);
}
exports.recordOTCheckIn = (0, https_1.onCall)({ region: "asia-southeast1", cors: callableCorsOrigins, invoker: "public" }, async (request) => {
    var _a, _b;
    if (!request.auth) {
        throw new https_1.HttpsError("unauthenticated", "Must be signed in");
    }
    logAppCheckShadow(request.app, "recordOTCheckIn");
    const data = request.data;
    (0, attendance_auth_1.assertCallerOwnsAttendance)(request.auth.uid, data.userUuid, "check in");
    await assertActiveForAttendance(data.userUuid);
    const location = requireOTEvidence(data);
    const { date, isoDate, checkTime } = getVientianeParts();
    const ot = await findTodayOTRequest(data.userUuid, isoDate);
    if (!ot) {
        throw new https_1.HttpsError("failed-precondition", "ທ່ານບໍ່ມີຄຳຂໍ OT ທີ່ອະນຸມັດແລ້ວສຳລັບມື້ນີ້");
    }
    const attendanceId = `${data.userUuid}_${date}`;
    const ref = admin.firestore().collection("attendanceOT").doc(attendanceId);
    const existing = await ref.get();
    if ((_a = existing.data()) === null || _a === void 0 ? void 0 : _a.checkInTime) {
        throw new https_1.HttpsError("already-exists", "ທ່ານ Check-In OT ມື້ນີ້ແລ້ວ");
    }
    const userAgent = request.rawRequest.headers["user-agent"];
    await assertDeviceNotUsedByOtherAccount(isoDate, data.userUuid, data.deviceLocalId, data.deviceFingerprint, "checkInTime", "ອຸປະກອນນີ້ຖືກໃຊ້ Check-In OT ມື້ນີ້ແລ້ວດ້ວຍບັນຊີອື່ນ ❌", "attendanceOT");
    const status = (0, attendance_ot_1.computeOTCheckInStatus)(checkTime, ot.startTime);
    const ip = requestIp(request.rawRequest);
    const priorLocationPoint = await getPriorLocationPoint(data.userUuid, isoDate);
    // isOffsite=true: no office to be near, so the "too precise for indoors"
    // heuristic doesn't apply; impossible-travel still runs.
    const locationFlags = computeLocationFlags(location, data.accuracy, true, timestampFromParts(isoDate, checkTime), priorLocationPoint);
    await ref.set(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign({ _id: attendanceId, uid: data.userUuid, userUuid: data.userUuid, date, dateKey: isoDate, checkInTime: checkTime, status, checkInLocation: location, checkInImageURL: data.imageURL, otRequestId: ot.id }, (ot.requestNo ? { otRequestNo: ot.requestNo } : {})), (ot.startTime ? { otStartTime: ot.startTime } : {})), (ot.endTime ? { otEndTime: ot.endTime } : {})), (data.fullNameEn != null ? { fullNameEn: data.fullNameEn } : {})), (data.fullNameLo != null ? { fullNameLo: data.fullNameLo } : {})), (data.jobTitle != null ? { jobTitle: data.jobTitle } : {})), (data.jobTitleLo != null ? { jobTitleLo: data.jobTitleLo } : {})), (data.employeeImage != null ? { employeeImage: data.employeeImage } : {})), (data.department ? { department: data.department } : {})), (data.workLocation ? { workLocation: data.workLocation } : {})), (data.deviceLocalId ? { deviceLocalId: data.deviceLocalId } : {})), (data.deviceFingerprint ? { deviceFingerprint: data.deviceFingerprint } : {})), (data.deviceModel ? { deviceModel: data.deviceModel } : {})), (data.accuracy != null ? { checkInAccuracy: data.accuracy } : {})), (ip ? { checkInIp: ip } : {})), (userAgent ? { checkInUserAgent: userAgent } : {})), (locationFlags.length > 0 ? { checkInLocationFlags: locationFlags } : {})), { note: null, createdAt: new Date().toISOString(), createdBy: data.userUuid, updatedAt: new Date().toISOString(), updatedBy: data.userUuid }), { merge: true });
    if (locationFlags.length > 0) {
        await logLocationFlagAudit({
            action: "attendanceOT.checkIn.locationFlag",
            actorUid: request.auth.uid,
            actorName: data.fullNameLo || data.fullNameEn,
            targetId: attendanceId,
            after: { locationFlags, location, accuracy: (_b = data.accuracy) !== null && _b !== void 0 ? _b : null },
            ipAddress: ip,
            userAgent,
        });
    }
    return { attendanceId, date, isoDate, checkTime, status, otRequestId: ot.id };
});
exports.recordOTCheckOut = (0, https_1.onCall)({ region: "asia-southeast1", cors: callableCorsOrigins, invoker: "public" }, async (request) => {
    var _a;
    if (!request.auth) {
        throw new https_1.HttpsError("unauthenticated", "Must be signed in");
    }
    logAppCheckShadow(request.app, "recordOTCheckOut");
    const data = request.data;
    (0, attendance_auth_1.assertCallerOwnsAttendance)(request.auth.uid, data.userUuid, "check out");
    await assertActiveForAttendance(data.userUuid);
    const location = requireOTEvidence(data);
    const { date, isoDate, checkTime } = getVientianeParts();
    const attendanceId = `${data.userUuid}_${date}`;
    const ref = admin.firestore().collection("attendanceOT").doc(attendanceId);
    const existingData = (await ref.get()).data();
    const checkInTime = existingData === null || existingData === void 0 ? void 0 : existingData.checkInTime;
    if (!checkInTime) {
        throw new https_1.HttpsError("failed-precondition", "ກະລຸນາ Check-In OT ກ່ອນ");
    }
    if (existingData === null || existingData === void 0 ? void 0 : existingData.checkOutTime) {
        throw new https_1.HttpsError("already-exists", "ທ່ານ Check-Out OT ມື້ນີ້ແລ້ວ");
    }
    const userAgent = request.rawRequest.headers["user-agent"];
    await assertDeviceNotUsedByOtherAccount(isoDate, data.userUuid, data.deviceLocalId, data.deviceFingerprint, "checkOutTime", "ອຸປະກອນນີ້ຖືກໃຊ້ Check-Out OT ມື້ນີ້ແລ້ວດ້ວຍບັນຊີອື່ນ ❌", "attendanceOT");
    const ip = requestIp(request.rawRequest);
    const checkInLoc = existingData === null || existingData === void 0 ? void 0 : existingData.checkInLocation;
    const locationFlags = computeLocationFlags(location, data.accuracy, true, timestampFromParts(isoDate, checkTime), (checkInLoc === null || checkInLoc === void 0 ? void 0 : checkInLoc.lat) != null && (checkInLoc === null || checkInLoc === void 0 ? void 0 : checkInLoc.lng) != null
        ? { lat: checkInLoc.lat, lng: checkInLoc.lng, timestampMs: timestampFromParts(isoDate, checkInTime) }
        : null);
    const workHours = (0, attendance_ot_1.calcWorkHours)(checkInTime, checkTime);
    await ref.set(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign({ checkOutTime: checkTime, workHours, checkOutLocation: location, checkOutImageURL: data.imageURL }, (data.deviceLocalId ? { deviceLocalId: data.deviceLocalId } : {})), (data.deviceFingerprint ? { deviceFingerprint: data.deviceFingerprint } : {})), (data.deviceModel ? { deviceModel: data.deviceModel } : {})), (data.accuracy != null ? { checkOutAccuracy: data.accuracy } : {})), (ip ? { checkOutIp: ip } : {})), (userAgent ? { checkOutUserAgent: userAgent } : {})), (locationFlags.length > 0 ? { checkOutLocationFlags: locationFlags } : {})), { updatedAt: new Date().toISOString(), updatedBy: data.userUuid }), { merge: true });
    if (locationFlags.length > 0) {
        await logLocationFlagAudit({
            action: "attendanceOT.checkOut.locationFlag",
            actorUid: request.auth.uid,
            actorName: data.fullNameLo || data.fullNameEn,
            targetId: attendanceId,
            after: { locationFlags, location, accuracy: (_a = data.accuracy) !== null && _a !== void 0 ? _a : null },
            ipAddress: ip,
            userAgent,
        });
    }
    return { attendanceId, checkOutTime: checkTime, workHours };
});
exports.logAuditEvent = (0, https_1.onCall)({ region: "asia-southeast1", cors: callableCorsOrigins, invoker: "public" }, async (request) => {
    var _a, _b, _c, _d, _e, _f, _g;
    if (!request.auth) {
        throw new https_1.HttpsError("unauthenticated", "Must be signed in");
    }
    const data = request.data;
    if (!data.action || !data.targetType || !data.targetId || !data.status) {
        throw new https_1.HttpsError("invalid-argument", "action, targetType, targetId, status are required");
    }
    const forwardedFor = request.rawRequest.headers["x-forwarded-for"];
    const ipAddress = (_c = (_b = (_a = (Array.isArray(forwardedFor) ? forwardedFor[0] : forwardedFor)) === null || _a === void 0 ? void 0 : _a.split(",")[0]) === null || _b === void 0 ? void 0 : _b.trim()) !== null && _c !== void 0 ? _c : request.rawRequest.ip;
    const userAgent = request.rawRequest.headers["user-agent"];
    const entry = Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign(Object.assign({ systemType: "portal", action: data.action, actorUid: request.auth.uid, actorName: (_d = data.actorName) !== null && _d !== void 0 ? _d : "", actorRoleUuid: (_e = data.actorRoleUuid) !== null && _e !== void 0 ? _e : "" }, (data.actorRoleName != null
        ? { actorRoleName: data.actorRoleName }
        : {})), (data.workLocation != null ? { workLocation: data.workLocation } : {})), { targetType: data.targetType, targetId: data.targetId }), (data.targetName != null ? { targetName: data.targetName } : {})), { 
        // Always present — {} when the action has no natural prior/new state
        // (e.g. login/logout) rather than omitting the field entirely.
        before: (_f = data.before) !== null && _f !== void 0 ? _f : {}, after: (_g = data.after) !== null && _g !== void 0 ? _g : {} }), (data.changedFields != null
        ? { changedFields: data.changedFields }
        : {})), (data.reason != null ? { reason: data.reason } : {})), { status: data.status }), (data.errorMessage != null ? { errorMessage: data.errorMessage } : {})), (ipAddress != null ? { ipAddress } : {})), (userAgent != null ? { userAgent } : {})), (data.requestUrl != null ? { requestUrl: data.requestUrl } : {})), (data.companyId != null ? { companyId: data.companyId } : {})), (data.branchId != null ? { branchId: data.branchId } : {})), { createdAt: new Date().toISOString() });
    const docRef = await admin.firestore().collection("auditLogs").add(entry);
    return { id: docRef.id };
});
async function loadFormCaller(uid) {
    var _a, _b;
    const snap = await admin.firestore().collection("employees").doc(uid).get();
    const data = snap.data();
    if (!data || data.status === "delete" || data.status === "resigned") {
        throw new https_1.HttpsError("permission-denied", "ບໍ່ພົບຂໍ້ມູນພະນັກງານ");
    }
    return {
        uid,
        workLocationUuid: ((_a = data.workLocation) === null || _a === void 0 ? void 0 : _a.uuid) || undefined,
        departmentUuid: ((_b = data.department) === null || _b === void 0 ? void 0 : _b.uuid) || undefined,
        employmentStatus: data.employmentStatus || undefined,
        data,
    };
}
function requireFormId(raw) {
    if (typeof raw !== "string" || !/^[A-Za-z0-9_-]{1,64}$/.test(raw)) {
        throw new https_1.HttpsError("invalid-argument", "formId ບໍ່ຖືກຕ້ອງ");
    }
    return raw;
}
const formSections = (form) => Array.isArray(form.sections) ? form.sections : [];
// ສະຖານະຈິງ ຕາມເວລາປັດຈຸບັນ (ຕັ້ງເວລາເປີດ/ປິດ) — ບໍ່ລໍຖ້າ cron syncFormSchedules
const formState = (form) => (0, forms_1.effectiveFormStatus)(form.status, form.schedule, new Date());
// ພະນັກງານເຫັນໃນລາຍການ: ລໍຖ້າເປີດ (ຕັ້ງເວລາ), ເປີດ, ປິດ — ສະບັບຮ່າງ/ລົບ ບໍ່ເຫັນ
const isVisibleForm = (form) => formState(form) !== "draft";
// details.code ຂອງ error — portal app/dashboard/attendance/page.tsx ໃຊ້ຄ່າດຽວກັນ
const MANDATORY_FORM_REQUIRED_CODE = "mandatory-form-required";
/**
 * ມື້ສຸດທ້າຍຂອງຟອມບັງຄັບຕອບ (isMandatoryDueOn) ທີ່ພະນັກງານຢູ່ໃນກຸ່ມເປົ້າໝາຍ ແຕ່ຍັງບໍ່ສົ່ງ → ບໍ່ໃຫ້ Check-out.
 * ໃຊ້ query ດຽວກັບ listMyForms (audienceKeys array-contains-any — ບໍ່ຕ້ອງມີ composite index).
 */
async function assertNoPendingMandatoryForm(uid, isoDate) {
    var _a, _b;
    const db = admin.firestore();
    const empData = (await db.collection("employees").doc(uid).get()).data();
    if (!empData)
        return;
    const caller = {
        uid,
        workLocationUuid: ((_a = empData.workLocation) === null || _a === void 0 ? void 0 : _a.uuid) || undefined,
        departmentUuid: ((_b = empData.department) === null || _b === void 0 ? void 0 : _b.uuid) || undefined,
        employmentStatus: empData.employmentStatus || undefined,
    };
    const now = new Date();
    const snap = await db
        .collection("forms")
        .where("audienceKeys", "array-contains-any", (0, forms_1.employeeAudienceKeys)(caller))
        .get();
    const due = snap.docs.filter((d) => {
        const form = d.data();
        return ((0, forms_1.isMandatoryDueOn)(form, isoDate, now) &&
            (0, forms_1.isInAudience)(form.audienceKeys, caller, form.audienceExcludedUids));
    });
    if (due.length === 0)
        return;
    const responses = await db.getAll(...due.map((d) => d.ref.collection("responses").doc(uid)));
    const pending = due.find((_, i) => { var _a; return !((_a = responses[i].data()) === null || _a === void 0 ? void 0 : _a.submittedAt); });
    if (!pending)
        return;
    const title = pending.data().title || "ແບບສອບຖາມ";
    throw new https_1.HttpsError("failed-precondition", `ກະລຸນາຕອບແບບສອບຖາມ "${title}" ກ່ອນ Check-out (ມື້ນີ້ມື້ສຸດທ້າຍ)`, { code: MANDATORY_FORM_REQUIRED_CODE, formId: pending.id });
}
const isQuizForm = (form) => { var _a; return ((_a = form.settings) === null || _a === void 0 ? void 0 : _a.isQuiz) === true; };
// Quiz ແກ້ຄຳຕອບບໍ່ໄດ້ສະເໝີ — ບໍ່ດັ່ງນັ້ນເບິ່ງເສີຍແລ້ວກັບໄປແກ້ໃຫ້ໄດ້ຄະແນນເຕັມ
const canEditResponse = (form) => { var _a; return ((_a = form.settings) === null || _a === void 0 ? void 0 : _a.allowEdit) === true && !isQuizForm(form); };
const formShowResult = (form) => { var _a; return isQuizForm(form) ? (0, forms_1.toShowResult)((_a = form.settings) === null || _a === void 0 ? void 0 : _a.showResult) : "none"; };
const answerKeyRef = (formRef) => formRef.collection("private").doc("answerKey");
const parseAnswerKey = (data) => { var _a; return ((_a = data === null || data === void 0 ? void 0 : data.questions) !== null && _a !== void 0 ? _a : {}); };
const formDraw = (form) => { var _a; return (0, forms_1.toDrawSettings)((_a = form.settings) === null || _a === void 0 ? void 0 : _a.draw); };
// ຈັບເວລາຕອບ (ນາທີ, 0 = ບໍ່ຈັບ) — ເບິ່ງ attemptDeadline ໃນ ./forms.ts
const formTimeLimit = (form) => { var _a; return (0, forms_1.toTimeLimitMinutes)((_a = form.settings) === null || _a === void 0 ? void 0 : _a.timeLimitMinutes); };
// ເວລາທີ່ກົດ "ພ້ອມ" (startMyForm) — ເກັບຄັ້ງດຽວ, ພະນັກງານອ່ານ/ຂຽນເອງບໍ່ໄດ້ (rules catch-all)
const attemptRef = (formRef, uid) => formRef.collection("attempts").doc(uid);
const deadlineOf = (form, startedAt) => { var _a; return startedAt ? (0, forms_1.attemptDeadline)(startedAt, formTimeLimit(form), (_a = form.schedule) === null || _a === void 0 ? void 0 : _a.closeAt) : null; };
// ຮ່າງຄຳຕອບຂອງຟອມຈັບເວລາ — portal ຂຽນເອງທຸກຄັ້ງທີ່ຕອບ/ອອກຈາກແອັບ (rules: ເຈົ້າຂອງ, updatedAt = ເວລາ
// server, attempt ຍັງບໍ່ສົ່ງ). cron syncFormSchedules ສົ່ງແທນຄົນທີ່ໝົດເວລາແລ້ວຍັງບໍ່ສົ່ງ
const draftRef = (formRef, uid) => formRef.collection("drafts").doc(uid);
// ກວດ + ຄິດຄະແນນ + ສ້າງ doc ຄຳຕອບ — submitFormResponse ແລະ cron (ສົ່ງຮ່າງແທນ) ໃຊ້ຮ່ວມກັນ.
// mode: strict = ກວດຄົບ, partial = ບໍ່ບັງຄັບຂໍ້ required (ໝົດເວລາ), salvage = ຮ່າງ (ຕັດຂໍ້ຜິດຮູບແບບອອກ)
function buildResponse(params) {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l;
    const { formId, form, caller, existing, assignedIds, rawAnswers, startedAt, mode } = params;
    const sections = assignedIds ? (0, forms_1.filterSections)(formSections(form), assignedIds) : formSections(form);
    // ຂ້າມ section ຕາມຄຳຕອບ: ຄິດເສັ້ນທາງຄືນເອງຈາກຄຳຕອບ (ບໍ່ເຊື່ອ client) ແລ້ວກວດ/ຄິດຄະແນນສະເພາະ
    // section ທີ່ຜ່ານ — ຄຳຕອບຂອງ section ທີ່ບໍ່ໄດ້ຜ່ານຖືກຕັດອອກ. ສຸ່ມແຍກແຕ່ລະຄົນ ບໍ່ໃຊ້ການຂ້າມ
    const raw = rawAnswers && typeof rawAnswers === "object" && !Array.isArray(rawAnswers) ? rawAnswers : {};
    const visited = assignedIds ? null : (0, forms_1.visitedSections)(sections, raw);
    const scope = visited !== null && visited !== void 0 ? visited : sections;
    const answers = mode === "salvage"
        ? (0, forms_1.salvageAnswers)(scope, raw, caller.uid)
        : (0, forms_1.validateAnswers)(scope, rawAnswers, { partial: mode === "partial", voterUid: caller.uid });
    const score = isQuizForm(form) ? (0, forms_1.gradeAnswers)(scope, answers, params.answerKey) : null;
    const now = new Date().toISOString();
    const emp = caller.data;
    const submittedAt = (_a = existing === null || existing === void 0 ? void 0 : existing.submittedAt) !== null && _a !== void 0 ? _a : now;
    return {
        score,
        submittedAt,
        updatedAt: now,
        doc: Object.assign(Object.assign(Object.assign(Object.assign(Object.assign({ formId, uid: caller.uid, answers, 
            // snapshot ຕອນຕອບ — ໜ້າຜົນ (admin) ໃຊ້ສະແດງຊື່/ພະແນກ ໂດຍບໍ່ຕ້ອງ join
            employee: {
                name: `${(_b = emp.firstNameLo) !== null && _b !== void 0 ? _b : ""} ${(_c = emp.lastNameLo) !== null && _c !== void 0 ? _c : ""}`.trim(),
                jobTitle: emp.jobTitleLo || emp.jobTitle || "",
                departmentUuid: (_d = caller.departmentUuid) !== null && _d !== void 0 ? _d : "",
                departmentTitle: (_f = (_e = emp.department) === null || _e === void 0 ? void 0 : _e.title) !== null && _f !== void 0 ? _f : "",
                workLocationUuid: (_g = caller.workLocationUuid) !== null && _g !== void 0 ? _g : "",
                workLocationName: (_j = (_h = emp.workLocation) === null || _h === void 0 ? void 0 : _h.nameLo) !== null && _j !== void 0 ? _j : "",
                employmentStatus: (_k = caller.employmentStatus) !== null && _k !== void 0 ? _k : "",
            } }, (score ? { score } : {})), (assignedIds ? { assignedQuestionIds: assignedIds } : {})), (visited ? { visitedSectionIds: visited.map((section) => section.id) } : {})), (startedAt ? { startedAt } : {})), { submittedAt, updatedAt: now, editCount: existing ? ((_l = existing.editCount) !== null && _l !== void 0 ? _l : 0) + 1 : 0 }),
    };
}
// ຊຸດຄຳຖາມທີ່ສຸ່ມໃຫ້ແຕ່ລະຄົນ (ສຸ່ມແຍກແຕ່ລະຄົນ) — ພະນັກງານອ່ານ/ຂຽນເອງບໍ່ໄດ້ (rules catch-all)
const assignmentRef = (formRef, uid) => formRef.collection("assignments").doc(uid);
// usage = ແຕ່ລະຂໍ້ຖືກແຈກໄປແລ້ວຈັກຄົນ (ເລືອກຂໍ້ທີ່ໃຊ້ໜ້ອຍສຸດກ່ອນ)
const drawStateRef = (formRef) => formRef.collection("private").doc("drawState");
// ສຸ່ມໃຫ້ຄັ້ງທຳອິດທີ່ເປີດຟອມ ແລ້ວເກັບໄວ້ — ເປີດຄືນໄດ້ຊຸດເດີມ. ທຸກຄົນອັບເດດ drawState ດຽວກັນ:
// ຖ້າ transaction ລົ້ມ (ຄົນເປີດພ້ອມກັນຫຼາຍເກີນ) → ສຸ່ມດ້ວຍ seed ໂດຍບໍ່ນັບ usage ແທນທີ່ຈະ error
async function getOrCreateAssignment(formRef, form, uid) {
    var _a, _b, _c, _d;
    const ref = assignmentRef(formRef, uid);
    const existing = await ref.get();
    if (existing.exists)
        return (_b = (_a = existing.data()) === null || _a === void 0 ? void 0 : _a.questionIds) !== null && _b !== void 0 ? _b : [];
    const db = admin.firestore();
    const sections = formSections(form);
    const draw = formDraw(form);
    const seed = `${formRef.id}:${uid}`;
    try {
        return await db.runTransaction(async (tx) => {
            var _a, _b, _c, _d;
            const [assignmentSnap, stateSnap] = await Promise.all([tx.get(ref), tx.get(drawStateRef(formRef))]);
            if (assignmentSnap.exists)
                return (_b = (_a = assignmentSnap.data()) === null || _a === void 0 ? void 0 : _a.questionIds) !== null && _b !== void 0 ? _b : [];
            const usage = ((_d = (_c = stateSnap.data()) === null || _c === void 0 ? void 0 : _c.usage) !== null && _d !== void 0 ? _d : {});
            const ids = (0, forms_1.drawQuestionIds)(sections, draw, usage, seed);
            tx.set(ref, { questionIds: ids, assignedAt: new Date().toISOString() });
            tx.set(drawStateRef(formRef), { usage: Object.fromEntries(ids.map((id) => [id, admin.firestore.FieldValue.increment(1)])) }, { merge: true });
            return ids;
        });
    }
    catch (err) {
        console.warn(`[form-draw]: transaction failed for ${formRef.id}/${uid}, seeded fallback`, err);
        const ids = (0, forms_1.drawQuestionIds)(sections, draw, {}, seed);
        try {
            await ref.create({ questionIds: ids, assignedAt: new Date().toISOString(), fallback: true });
            return ids;
        }
        catch (_e) {
            // ອີກ request ສ້າງໄປກ່ອນແລ້ວ — ໃຊ້ອັນນັ້ນ
            return (_d = (_c = (await ref.get()).data()) === null || _c === void 0 ? void 0 : _c.questionIds) !== null && _d !== void 0 ? _d : ids;
        }
    }
}
exports.listMyForms = (0, https_1.onCall)({ region: "asia-southeast1", cors: callableCorsOrigins, invoker: "public" }, async (request) => {
    var _a;
    if (!request.auth) {
        throw new https_1.HttpsError("unauthenticated", "Must be signed in");
    }
    // month "YYYY-MM" (ເດືອນປັດຈຸບັນ ຫຼື ຍ້ອນຫຼັງ 3 ເດືອນ) — ບໍ່ສົ່ງມາ = ທຸກເດືອນ (portal ລຸ້ນເກົ່າ)
    const rawMonth = (_a = request.data) === null || _a === void 0 ? void 0 : _a.month;
    const now = new Date();
    if (rawMonth !== undefined && rawMonth !== null && !(0, forms_1.selectableFormMonths)(now).includes(rawMonth)) {
        throw new https_1.HttpsError("invalid-argument", "ເດືອນບໍ່ຖືກຕ້ອງ");
    }
    const month = typeof rawMonth === "string" ? rawMonth : null;
    const caller = await loadFormCaller(request.auth.uid);
    const db = admin.firestore();
    const snap = await db
        .collection("forms")
        .where("audienceKeys", "array-contains-any", (0, forms_1.employeeAudienceKeys)(caller))
        .get();
    // ກັ່ນຕອງເດືອນກ່ອນອ່ານຄຳຕອບ — ບໍ່ຕ້ອງ getAll ຂອງຟອມນອກເດືອນ
    const published = snap.docs.filter((d) => {
        const form = d.data();
        return (isVisibleForm(form) &&
            (!month || (0, forms_1.isFormInMonth)(form, month, now)) &&
            (0, forms_1.isInAudience)(form.audienceKeys, caller, form.audienceExcludedUids));
    });
    const responses = published.length
        ? await db.getAll(...published.map((d) => d.ref.collection("responses").doc(caller.uid)))
        : [];
    const forms = published
        .map((d, i) => {
        var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m;
        const form = d.data();
        const response = responses[i].data();
        const score = response === null || response === void 0 ? void 0 : response.score;
        return {
            id: d.id,
            title: (_a = form.title) !== null && _a !== void 0 ? _a : "",
            description: (_b = form.description) !== null && _b !== void 0 ? _b : "",
            status: formState(form),
            openAt: (_d = (_c = form.schedule) === null || _c === void 0 ? void 0 : _c.openAt) !== null && _d !== void 0 ? _d : null,
            closeAt: (_f = (_e = form.schedule) === null || _e === void 0 ? void 0 : _e.closeAt) !== null && _f !== void 0 ? _f : null,
            questionCount: formDraw(form).enabled
                ? (0, forms_1.drawSize)(formSections(form), formDraw(form))
                : formSections(form).reduce((n, s) => { var _a, _b; return n + ((_b = (_a = s.questions) === null || _a === void 0 ? void 0 : _a.length) !== null && _b !== void 0 ? _b : 0); }, 0),
            allowEdit: canEditResponse(form),
            isQuiz: isQuizForm(form),
            timeLimitMinutes: formTimeLimit(form),
            mandatory: ((_g = form.settings) === null || _g === void 0 ? void 0 : _g.mandatory) === true,
            openedAt: (_l = (_k = (_h = form.openedAt) !== null && _h !== void 0 ? _h : (_j = form.schedule) === null || _j === void 0 ? void 0 : _j.openAt) !== null && _k !== void 0 ? _k : form.createdAt) !== null && _l !== void 0 ? _l : "",
            submittedAt: (_m = response === null || response === void 0 ? void 0 : response.submittedAt) !== null && _m !== void 0 ? _m : null,
            score: score && formShowResult(form) !== "none"
                ? { earned: score.earned, total: score.total }
                : null,
        };
    })
        // ຟອມທີ່ປິດແລ້ວ ສະແດງສະເພາະອັນທີ່ເຄີຍຕອບ (ເບິ່ງຄຳຕອບຍ້ອນຫຼັງ)
        .filter((f) => f.status !== "closed" || f.submittedAt)
        .sort((a, b) => b.openedAt.localeCompare(a.openedAt));
    return { forms };
});
exports.getMyForm = (0, https_1.onCall)({ region: "asia-southeast1", cors: callableCorsOrigins, invoker: "public" }, async (request) => {
    var _a, _b, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s;
    if (!request.auth) {
        throw new https_1.HttpsError("unauthenticated", "Must be signed in");
    }
    const formId = requireFormId((_a = request.data) === null || _a === void 0 ? void 0 : _a.formId);
    const caller = await loadFormCaller(request.auth.uid);
    const formRef = admin.firestore().collection("forms").doc(formId);
    const [formSnap, responseSnap, attemptSnap, draftSnap] = await Promise.all([
        formRef.get(),
        formRef.collection("responses").doc(caller.uid).get(),
        attemptRef(formRef, caller.uid).get(),
        draftRef(formRef, caller.uid).get(),
    ]);
    const form = formSnap.data();
    const response = responseSnap.data();
    // ຍ້າຍພະແນກ/ສາຂາ ຫຼັງຕອບແລ້ວ ຍັງເບິ່ງຄຳຕອບຂອງຕົນໄດ້
    if (!form || !isVisibleForm(form) || (!(0, forms_1.isInAudience)(form.audienceKeys, caller, form.audienceExcludedUids) && !response)) {
        throw new https_1.HttpsError("not-found", "ບໍ່ພົບແບບຟອມ ຫຼື ທ່ານບໍ່ມີສິດຕອບແບບຟອມນີ້");
    }
    const state = formState(form);
    if (state === "scheduled") {
        throw new https_1.HttpsError("failed-precondition", "ແບບຟອມນີ້ຍັງບໍ່ເປີດຮັບຄຳຕອບ");
    }
    // ຈັບເວລາ ແລະ ຍັງບໍ່ໄດ້ຕອບ: ກ່ອນກົດ "ພ້ອມ" ຫຼື ໝົດເວລາແລ້ວ → ບໍ່ສົ່ງຄຳຖາມ (ກັນເບິ່ງກ່ອນເລີ່ມນັບ)
    const timeLimit = formTimeLimit(form);
    const startedAt = (_b = attemptSnap.data()) === null || _b === void 0 ? void 0 : _b.startedAt;
    const deadline = timeLimit ? deadlineOf(form, startedAt) : null;
    const nowMs = Date.now();
    const expired = deadline !== null && nowMs >= deadline;
    const hideQuestions = timeLimit > 0 && !response && (!startedAt || expired);
    // ສຸ່ມແຍກແຕ່ລະຄົນ: ສະແດງສະເພາະຊຸດຂອງຄົນນີ້ (ຕອບແລ້ວ → ຊຸດທີ່ເກັບໄວ້ໃນຄຳຕອບ)
    let sections = hideQuestions ? [] : formSections(form);
    if (!hideQuestions && formDraw(form).enabled) {
        const ids = (_c = response === null || response === void 0 ? void 0 : response.assignedQuestionIds) !== null && _c !== void 0 ? _c : (state === "open" && (0, forms_1.isInAudience)(form.audienceKeys, caller, form.audienceExcludedUids)
            ? await getOrCreateAssignment(formRef, form, caller.uid)
            : []);
        // section ທີ່ບໍ່ມີຂໍ້ໃດຖືກສຸ່ມໃຫ້ຄົນນີ້ — ບໍ່ສະແດງ (ບໍ່ໃຫ້ມີໜ້າເປົ່າ)
        sections = (0, forms_1.filterSections)(sections, ids).filter((s) => { var _a; return ((_a = s.questions) !== null && _a !== void 0 ? _a : []).length > 0; });
    }
    const visibleIds = new Set(sections.flatMap((s) => { var _a; return ((_a = s.questions) !== null && _a !== void 0 ? _a : []).map((q) => q.id); }));
    const isQuiz = isQuizForm(form);
    const showResult = formShowResult(form);
    const fullKey = isQuiz ? parseAnswerKey((await answerKeyRef(formRef).get()).data()) : {};
    const key = Object.fromEntries(Object.entries(fullKey).filter(([id]) => visibleIds.has(id)));
    // ຄະແນນຕໍ່ຂໍ້ບໍ່ແມ່ນຄວາມລັບ (ສະແດງຕອນຕອບ); ເສີຍສົ່ງໃຫ້ສະເພາະຫຼັງຕອບແລ້ວ ແລະ ຕັ້ງ scoreAndAnswers
    const questionPoints = Object.fromEntries(Object.entries(key).map(([id, entry]) => [id, Math.max(0, Number(entry.points) || 0)]));
    const score = response === null || response === void 0 ? void 0 : response.score;
    const revealAnswers = !!response && showResult === "scoreAndAnswers";
    return {
        form: {
            id: formSnap.id,
            title: (_d = form.title) !== null && _d !== void 0 ? _d : "",
            description: (_e = form.description) !== null && _e !== void 0 ? _e : "",
            status: state,
            closeAt: (_g = (_f = form.schedule) === null || _f === void 0 ? void 0 : _f.closeAt) !== null && _g !== void 0 ? _g : null,
            allowEdit: canEditResponse(form),
            isQuiz,
            showResult,
            questionPoints,
            // null = ບໍ່ຈັບເວລາ. serverNow ໃຫ້ portal ແກ້ໂມງເຄື່ອງທີ່ບໍ່ກົງ
            timer: timeLimit
                ? {
                    limitMinutes: timeLimit,
                    startedAt: startedAt !== null && startedAt !== void 0 ? startedAt : null,
                    deadline: deadline !== null ? new Date(deadline).toISOString() : null,
                    expired,
                    serverNow: new Date(nowMs).toISOString(),
                }
                : null,
            // ຮ່າງທີ່ບັນທຶກໄວ້ (ຟອມຈັບເວລາ, ຍັງບໍ່ສົ່ງ) — ເປີດໃໝ່/ປ່ຽນເຄື່ອງ ຕອບຕໍ່ໄດ້
            draft: startedAt && !response && !expired && draftSnap.exists
                ? {
                    answers: (_j = (_h = draftSnap.data()) === null || _h === void 0 ? void 0 : _h.answers) !== null && _j !== void 0 ? _j : {},
                    updatedAt: (_m = (_l = (_k = draftSnap.data()) === null || _k === void 0 ? void 0 : _k.updatedAt) === null || _l === void 0 ? void 0 : _l.toDate().toISOString()) !== null && _m !== void 0 ? _m : null,
                }
                : null,
            // ລຳດັບສຸ່ມຕໍ່ຄົນ (ຄົງທີ່) — ໜ້າຜົນຂອງ admin ໃຊ້ລຳດັບເດີມ
            sections: (0, forms_1.shuffleSectionsFor)(sections, `${formSnap.id}:${caller.uid}`, {
                questions: ((_o = form.settings) === null || _o === void 0 ? void 0 : _o.shuffleQuestions) === true,
                choices: ((_p = form.settings) === null || _p === void 0 ? void 0 : _p.shuffleOptions) === true,
            }),
        },
        response: response
            ? {
                answers: (_q = response.answers) !== null && _q !== void 0 ? _q : {},
                submittedAt: (_r = response.submittedAt) !== null && _r !== void 0 ? _r : null,
                updatedAt: (_s = response.updatedAt) !== null && _s !== void 0 ? _s : null,
                score: score && showResult !== "none"
                    ? Object.assign({ earned: score.earned, total: score.total }, (revealAnswers ? { results: score.results } : {})) : null,
                correctAnswers: revealAnswers
                    ? Object.fromEntries(Object.entries(key).map(([id, entry]) => { var _a; return [id, (_a = entry.correct) !== null && _a !== void 0 ? _a : []]; }))
                    : null,
            }
            : null,
    };
});
// ກົດ "ພ້ອມ" ຂອງຟອມທີ່ຈັບເວລາ — ບັນທຶກ startedAt ຄັ້ງດຽວ (ກົດຊ້ຳ / ເປີດຫຼາຍເຄື່ອງ ໄດ້ເວລາເດີມ).
// ຫຼັງຈາກນີ້ getMyForm ຈຶ່ງສົ່ງຄຳຖາມໃຫ້
exports.startMyForm = (0, https_1.onCall)({ region: "asia-southeast1", cors: callableCorsOrigins, invoker: "public" }, async (request) => {
    var _a;
    if (!request.auth) {
        throw new https_1.HttpsError("unauthenticated", "Must be signed in");
    }
    const formId = requireFormId((_a = request.data) === null || _a === void 0 ? void 0 : _a.formId);
    const caller = await loadFormCaller(request.auth.uid);
    const db = admin.firestore();
    const formRef = db.collection("forms").doc(formId);
    const ref = attemptRef(formRef, caller.uid);
    const startedAt = await db.runTransaction(async (tx) => {
        var _a;
        const [formSnap, responseSnap, attemptSnap] = await Promise.all([
            tx.get(formRef),
            tx.get(formRef.collection("responses").doc(caller.uid)),
            tx.get(ref),
        ]);
        const form = formSnap.data();
        if (!form || !isVisibleForm(form) || !(0, forms_1.isInAudience)(form.audienceKeys, caller, form.audienceExcludedUids)) {
            throw new https_1.HttpsError("not-found", "ບໍ່ພົບແບບຟອມ ຫຼື ທ່ານບໍ່ມີສິດຕອບແບບຟອມນີ້");
        }
        const existing = (_a = attemptSnap.data()) === null || _a === void 0 ? void 0 : _a.startedAt;
        if (existing)
            return existing;
        if (formState(form) !== "open") {
            throw new https_1.HttpsError("failed-precondition", "ແບບຟອມນີ້ບໍ່ໄດ້ເປີດຮັບຄຳຕອບ");
        }
        if (!formTimeLimit(form)) {
            throw new https_1.HttpsError("failed-precondition", "ແບບຟອມນີ້ບໍ່ໄດ້ຈັບເວລາ");
        }
        if (responseSnap.exists) {
            throw new https_1.HttpsError("already-exists", "ທ່ານໄດ້ຕອບແບບຟອມນີ້ແລ້ວ");
        }
        const now = new Date().toISOString();
        // finalized: ສົ່ງແລ້ວ (ເອງ ຫຼື cron ສົ່ງແທນ) — cron ຫາສະເພາະອັນທີ່ຍັງ false
        tx.set(ref, { uid: caller.uid, startedAt: now, finalized: false });
        return now;
    });
    return { startedAt };
});
exports.submitFormResponse = (0, https_1.onCall)({ region: "asia-southeast1", cors: callableCorsOrigins, invoker: "public" }, async (request) => {
    if (!request.auth) {
        throw new https_1.HttpsError("unauthenticated", "Must be signed in");
    }
    const payload = request.data;
    const formId = requireFormId(payload === null || payload === void 0 ? void 0 : payload.formId);
    const caller = await loadFormCaller(request.auth.uid);
    const db = admin.firestore();
    const formRef = db.collection("forms").doc(formId);
    // doc id = uid → 1 ຄົນ 1 ຄຳຕອບ
    const responseRef = formRef.collection("responses").doc(caller.uid);
    return db.runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e;
        const [formSnap, responseSnap, keySnap, assignmentSnap, attemptSnap] = await Promise.all([
            tx.get(formRef),
            tx.get(responseRef),
            tx.get(answerKeyRef(formRef)),
            tx.get(assignmentRef(formRef, caller.uid)),
            tx.get(attemptRef(formRef, caller.uid)),
        ]);
        const form = formSnap.data();
        if (!form || !isVisibleForm(form) || !(0, forms_1.isInAudience)(form.audienceKeys, caller, form.audienceExcludedUids)) {
            throw new https_1.HttpsError("not-found", "ບໍ່ພົບແບບຟອມ ຫຼື ທ່ານບໍ່ມີສິດຕອບແບບຟອມນີ້");
        }
        const existing = responseSnap.data();
        const nowMs = Date.now();
        const timeLimit = formTimeLimit(form);
        const startedAt = (_a = attemptSnap.data()) === null || _a === void 0 ? void 0 : _a.startedAt;
        const deadline = timeLimit ? deadlineOf(form, startedAt) : null;
        // ໝົດເວລາ = deadline (ຈັບເວລາ) ຫຼື ເວລາປິດຟອມ (closeAt). portal ສົ່ງອັດຕະໂນມັດຕອນໝົດເວລາ —
        // ມາຮອດຫຼັງຟອມປິດໜ້ອຍໜຶ່ງ ຍັງຮັບ (admin ກົດປິດເອງ = ບໍ່ຮັບ)
        const closeMs = ((_b = form.schedule) === null || _b === void 0 ? void 0 : _b.closeAt) ? new Date(form.schedule.closeAt).getTime() : NaN;
        const endMs = deadline !== null && deadline !== void 0 ? deadline : (Number.isNaN(closeMs) ? null : closeMs);
        const state = formState(form);
        const inGrace = endMs !== null && state === "closed" && form.status !== "closed" && nowMs <= endMs + forms_1.TIMER_GRACE_MS;
        if (state !== "open" && !inGrace) {
            throw new https_1.HttpsError("failed-precondition", state === "scheduled" ? "ແບບຟອມນີ້ຍັງບໍ່ເປີດຮັບຄຳຕອບ" : "ແບບຟອມນີ້ປິດຮັບຄຳຕອບແລ້ວ");
        }
        if (existing && !canEditResponse(form)) {
            throw new https_1.HttpsError("already-exists", "ທ່ານໄດ້ຕອບແບບຟອມນີ້ແລ້ວ");
        }
        // ຕອບກ່ອນເປີດຈັບເວລາ (ບໍ່ມີ attempt) ແລ້ວແກ້ໄຂ — ບໍ່ຈັບເວລາການແກ້ໄຂ
        if (timeLimit && !startedAt && !existing) {
            throw new https_1.HttpsError("failed-precondition", "ກະລຸນາກົດ \"ເລີ່ມຕອບ\" ກ່ອນ");
        }
        if (deadline !== null && nowMs > deadline + forms_1.TIMER_GRACE_MS) {
            throw new https_1.HttpsError("failed-precondition", "ໝົດເວລາຕອບແລ້ວ");
        }
        // ໃກ້ໝົດ/ໝົດເວລາ: ສົ່ງອັດຕະໂນມັດໄດ້ ເຖິງຂໍ້ບັງຄັບຍັງບໍ່ໄດ້ຕອບ
        const partial = endMs !== null && nowMs >= endMs - forms_1.TIMER_PARTIAL_WINDOW_MS;
        // ສຸ່ມແຍກແຕ່ລະຄົນ: ກວດ ແລະ ຄິດຄະແນນສະເພາະຊຸດທີ່ໄດ້ຮັບ (ສ້າງຕອນ getMyForm)
        const draw = formDraw(form);
        const assignedIds = draw.enabled
            ? ((_c = existing === null || existing === void 0 ? void 0 : existing.assignedQuestionIds) !== null && _c !== void 0 ? _c : (_d = assignmentSnap.data()) === null || _d === void 0 ? void 0 : _d.questionIds)
            : undefined;
        if (draw.enabled && !assignedIds) {
            throw new https_1.HttpsError("failed-precondition", "ກະລຸນາເປີດແບບຟອມໃໝ່ອີກຄັ້ງ");
        }
        const { score, submittedAt, updatedAt: now, doc } = buildResponse({
            formId,
            form,
            caller,
            existing,
            assignedIds,
            rawAnswers: payload.answers,
            answerKey: parseAnswerKey(keySnap.data()),
            startedAt,
            mode: partial ? "partial" : "strict",
        });
        // portal ສົ່ງເອງຕອນໝົດເວລາ (ຜູ້ໃຊ້ບໍ່ໄດ້ກົດ) → ໝາຍ "ລະບົບສົ່ງແທນ" — ເຊື່ອສະເພາະຕອນໃກ້/ໝົດເວລາແທ້
        tx.set(responseRef, payload.auto === true && partial ? Object.assign(Object.assign({}, doc), { autoSubmitted: true }) : doc);
        if (!existing) {
            tx.update(formRef, { responseCount: admin.firestore.FieldValue.increment(1) });
        }
        // ຈັບເວລາ: ສົ່ງແລ້ວ → cron ບໍ່ສົ່ງແທນ, ຮ່າງບໍ່ຕ້ອງໃຊ້ອີກ
        if (attemptSnap.exists && ((_e = attemptSnap.data()) === null || _e === void 0 ? void 0 : _e.finalized) !== true) {
            tx.update(attemptSnap.ref, { finalized: true });
            tx.delete(draftRef(formRef, caller.uid));
        }
        const showResult = formShowResult(form);
        return {
            submittedAt,
            updatedAt: now,
            score: score && showResult !== "none" ? { earned: score.earned, total: score.total } : null,
        };
    });
});
// ແຈ້ງເຕືອນ push ຫາຜູ້ມີສິດຕອບ ຄັ້ງທຳອິດທີ່ຟອມເປີດຮັບຄຳຕອບ (ສ້າງແລ້ວເປີດເລີຍ ຫຼື ສະບັບຮ່າງ → ເປີດ).
// notifiedAt ກັນແຈ້ງຊ້ຳເມື່ອປິດແລ້ວເປີດຄືນ ຫຼື ເມື່ອ trigger ຖືກເອີ້ນຊ້ຳ.
exports.notifyFormOpened = (0, firestore_1.onDocumentWritten)({ document: "forms/{formId}", region: "asia-southeast1" }, async (event) => {
    var _a, _b;
    const before = (_a = event.data) === null || _a === void 0 ? void 0 : _a.before.data();
    const after = (_b = event.data) === null || _b === void 0 ? void 0 : _b.after.data();
    if (!after || after.status !== "open" || (before === null || before === void 0 ? void 0 : before.status) === "open" || after.notifiedAt)
        return;
    const db = admin.firestore();
    const formRef = db.collection("forms").doc(event.params.formId);
    // ຈອງ notifiedAt ກ່ອນສົ່ງ — trigger ເອີ້ນຊ້ຳ (at-least-once) ຈະບໍ່ສົ່ງຊ້ຳ
    const claimed = await db.runTransaction(async (tx) => {
        var _a;
        const snap = await tx.get(formRef);
        if ((_a = snap.data()) === null || _a === void 0 ? void 0 : _a.notifiedAt)
            return false;
        tx.update(formRef, { notifiedAt: new Date().toISOString() });
        return true;
    });
    if (!claimed)
        return;
    const employeesSnap = await db.collection("employees").get();
    const audienceDocs = employeesSnap.docs.filter((d) => {
        var _a, _b;
        const emp = d.data();
        if (emp.status === "delete" || emp.status === "resigned")
            return false;
        return (0, forms_1.isInAudience)(after.audienceKeys, {
            uid: d.id,
            workLocationUuid: ((_a = emp.workLocation) === null || _a === void 0 ? void 0 : _a.uuid) || undefined,
            departmentUuid: ((_b = emp.department) === null || _b === void 0 ? void 0 : _b.uuid) || undefined,
            employmentStatus: emp.employmentStatus || undefined,
        }, after.audienceExcludedUids);
    });
    if (audienceDocs.length === 0)
        return;
    const payload = payloadWithBadge({
        title: isQuizForm(after) ? "📝 ມີແບບທົດສອບໃໝ່!" : "📋 ມີແບບສອບຖາມໃໝ່!",
        body: after.title || "ກະລຸນາເຂົ້າໄປຕອບແບບຟອມ",
        icon: "/apple-icon.png",
        badge: "/SSMI.svg",
        url: `/dashboard/forms/fill?id=${event.params.formId}`,
    }, "form-open");
    const notified = await sendPushToEmployeeDocs(audienceDocs, payload, "form-open");
    console.log(`[form-open]: notified ${notified}/${audienceDocs.length} employees for ${event.params.formId}`);
});
// ອັບເດດ status ທີ່ເກັບໃຫ້ກົງກັບເວລາເປີດ/ປິດທີ່ຕັ້ງໄວ້ — callable ກວດເວລາເອງຢູ່ແລ້ວ (ແມ່ນຍຳ),
// cron ນີ້ມີໄວ້ໃຫ້: scheduled → open ຍິງ notifyFormOpened (push), ແລະ ໜ້າ admin ເຫັນສະຖານະຖືກ
exports.syncFormSchedules = (0, scheduler_1.onSchedule)({ schedule: "every 5 minutes", timeZone: TIMEZONE, region: "asia-southeast1" }, async () => {
    const db = admin.firestore();
    const now = new Date();
    const snap = await db.collection("forms").where("status", "in", ["scheduled", "open"]).get();
    let changed = 0;
    for (const d of snap.docs) {
        const form = d.data();
        const state = (0, forms_1.effectiveFormStatus)(form.status, form.schedule, now);
        if (state === form.status)
            continue;
        const at = now.toISOString();
        await d.ref.update(Object.assign(Object.assign(Object.assign({ status: state }, (state === "open" && !form.openedAt ? { openedAt: at } : {})), (state === "closed" ? { closedAt: at } : {})), { updatedAt: at, updatedBy: "ລະບົບ (ຕັ້ງເວລາ)" }));
        changed += 1;
    }
    if (changed)
        console.log(`[form-schedule]: updated ${changed}/${snap.size} forms`);
    await autoSubmitExpiredAttempts(now);
});
// ຟອມຈັບເວລາ: ຄົນທີ່ໝົດເວລາ (+ ເວລາຜ່ອນຜັນ) ແລ້ວຍັງບໍ່ສົ່ງ (ປິດແອັບ, ແບັດໝົດ, ເນັດຫຼຸດ) → ສົ່ງຮ່າງແທນ.
// ໃຊ້ສະເພາະຮ່າງທີ່ server ຮັບກ່ອນໝົດເວລາ (updatedAt ເປັນເວລາ server) — ຂຽນຫຼັງຈາກນັ້ນ = ບໍ່ນັບ.
// ບໍ່ມີຮ່າງ → ບັນທຶກຄຳຕອບເປົ່າ (ໜ້າຜົນເຫັນວ່າເລີ່ມແລ້ວ ແຕ່ບໍ່ໄດ້ຕອບ)
async function autoSubmitExpiredAttempts(now) {
    var _a;
    const db = admin.firestore();
    const forms = await db.collection("forms").where("settings.timeLimitMinutes", ">", 0).get();
    let submitted = 0;
    for (const formDoc of forms.docs) {
        const form = formDoc.data();
        if (!["open", "scheduled", "closed"].includes((_a = form.status) !== null && _a !== void 0 ? _a : ""))
            continue;
        // ປິດແລ້ວດົນກວ່າເວລາຕອບ + 1 ຊົ່ວໂມງ — ບໍ່ມີໃຜເຫຼືອເວລາແລ້ວ, ບໍ່ຕ້ອງ query
        const closedMs = form.status === "closed" && form.closedAt ? new Date(form.closedAt).getTime() : NaN;
        if (now.getTime() - closedMs > (formTimeLimit(form) + 60) * 60 * 1000)
            continue;
        const pending = await formDoc.ref.collection("attempts").where("finalized", "==", false).get();
        for (const attempt of pending.docs) {
            const deadline = deadlineOf(form, attempt.data().startedAt);
            if (deadline === null || now.getTime() < deadline + forms_1.TIMER_GRACE_MS)
                continue;
            try {
                if (await submitDraftFor(formDoc.ref, attempt.id))
                    submitted += 1;
            }
            catch (err) {
                console.error(`[form-auto-submit]: ${formDoc.id}/${attempt.id} failed`, err);
            }
        }
    }
    if (submitted)
        console.log(`[form-auto-submit]: submitted ${submitted} drafts`);
}
async function submitDraftFor(formRef, uid) {
    const db = admin.firestore();
    const aRef = attemptRef(formRef, uid);
    let caller;
    try {
        caller = await loadFormCaller(uid);
    }
    catch (_a) {
        // ລາອອກ/ລຶບແລ້ວ — ບໍ່ສົ່ງແທນ, ບໍ່ຕ້ອງກວດອີກ
        await aRef.update({ finalized: true, skipped: "employee-inactive" });
        return false;
    }
    return db.runTransaction(async (tx) => {
        var _a, _b, _c, _d, _e;
        const [formSnap, responseSnap, attemptSnap, draftSnap, keySnap, assignmentSnap] = await Promise.all([
            tx.get(formRef),
            tx.get(formRef.collection("responses").doc(uid)),
            tx.get(aRef),
            tx.get(draftRef(formRef, uid)),
            tx.get(answerKeyRef(formRef)),
            tx.get(assignmentRef(formRef, uid)),
        ]);
        const form = formSnap.data();
        const attempt = attemptSnap.data();
        if (!form || !attempt || attempt.finalized === true)
            return false;
        if (responseSnap.exists) {
            tx.update(aRef, { finalized: true });
            tx.delete(draftRef(formRef, uid));
            return false;
        }
        const startedAt = attempt.startedAt;
        const deadline = (_a = deadlineOf(form, startedAt)) !== null && _a !== void 0 ? _a : 0;
        // admin ກົດປິດຟອມເອງກ່ອນໝົດເວລາ → ນັບສະເພາະຮ່າງກ່ອນປິດ
        const closedMs = form.status === "closed" && form.closedAt ? new Date(form.closedAt).getTime() : NaN;
        const cutoff = Number.isNaN(closedMs) ? deadline : Math.min(deadline, closedMs);
        const draft = draftSnap.data();
        const draftAt = (_c = (_b = draft === null || draft === void 0 ? void 0 : draft.updatedAt) === null || _b === void 0 ? void 0 : _b.toMillis()) !== null && _c !== void 0 ? _c : Infinity;
        const rawAnswers = draft && draftAt <= cutoff + forms_1.TIMER_GRACE_MS ? draft.answers : {};
        const assignedIds = formDraw(form).enabled
            ? ((_e = (_d = assignmentSnap.data()) === null || _d === void 0 ? void 0 : _d.questionIds) !== null && _e !== void 0 ? _e : [])
            : undefined;
        const { doc } = buildResponse({
            formId: formRef.id,
            form,
            caller,
            existing: undefined,
            assignedIds,
            rawAnswers,
            answerKey: parseAnswerKey(keySnap.data()),
            startedAt,
            mode: "salvage",
        });
        tx.set(responseSnap.ref, Object.assign(Object.assign({}, doc), { autoSubmitted: true }));
        tx.update(formRef, { responseCount: admin.firestore.FieldValue.increment(1) });
        tx.update(aRef, { finalized: true });
        tx.delete(draftRef(formRef, uid));
        return true;
    });
}
// SSMI Stock (portal) — see stock.ts
__exportStar(require("./stock"), exports);
// SSMI Service Timer sign-in bridge — see timer.ts
__exportStar(require("./timer"), exports);
//# sourceMappingURL=index.js.map