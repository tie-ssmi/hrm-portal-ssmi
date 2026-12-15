"use strict";
// =========================================================================
// SSMI Service Timer — sign-in bridge to the `customer-service-timer` project.
//
// The Timer's data lives in another Firebase project, which has no login of its own. The portal
// signs in with Google on hrm-ssmi, then calls `timerToken`: this checks the caller's HRM role
// (employees/{uid}.rolesUid -> roles/{id}.role) and returns a custom token for the Timer project.
// The portal signs in there with it, and the Timer's firestore.rules
// (ssmi-service/firebase/timer/firestore.rules) check the claims (see timerPermsOf):
//   timer:  use the Timer — start/stop/save own sessions      (accessTimer | manageTimer)
//   all:    read live + history of every branch                (seeAllDepartment | admin view)
//   view:   open the Timer Admin, read-only                    (accessAdmin | manageTimer)
//   role:   "admin" (manageTimer: edit everything) | "viewer" (view only) | "user"
//   branch: Timer branch name, e.g. "ສຳນັກງານໃຫຍ່ ແຂວງຫຼວງພະບາງ"
//   email:  HRM email — the id of the caller's active session and `ownerId` of their records
//
// Signing a token for another project needs, once (no key file):
//   gcloud iam service-accounts add-iam-policy-binding \
//     firebase-adminsdk-fbsvc@customer-service-timer.iam.gserviceaccount.com \
//     --project customer-service-timer \
//     --member serviceAccount:39051360088-compute@developer.gserviceaccount.com \
//     --role roles/iam.serviceAccountTokenCreator
// =========================================================================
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
Object.defineProperty(exports, "__esModule", { value: true });
exports.timerToken = void 0;
exports.timerBranchOf = timerBranchOf;
exports.timerPermsOf = timerPermsOf;
const admin = __importStar(require("firebase-admin"));
const auth_1 = require("firebase-admin/auth");
const https_1 = require("firebase-functions/v2/https");
const stock_1 = require("./stock");
const REGION = "asia-southeast1";
const TIMER_PROJECT = "customer-service-timer";
/** Signs the custom tokens (the Timer project's Admin SDK service account). */
const TIMER_SIGNER = `firebase-adminsdk-fbsvc@${TIMER_PROJECT}.iam.gserviceaccount.com`;
/** Same origins as the Stock callables (portal dev server + hosting). */
const CORS = [
    /^http:\/\/(localhost|127\.0\.0\.1):\d+$/,
    /^https:\/\/.*\.web\.app$/,
    /^https:\/\/.*\.firebaseapp\.com$/,
    /^https:\/\/([a-z0-9-]+\.)*ssmilaos\.com$/,
];
/**
 * Timer branch names as stored on sessions. Same list as ssmi-service/src/lib/constants.ts
 * (TIMER_BRANCHES) — keep both in sync.
 */
const TIMER_BRANCHES = [
    "ສຳນັກງານໃຫຍ່ ແຂວງຫຼວງພະບາງ",
    "ໜ່ວຍບໍລິການ ແຂວງໄຊຍະບູລີ",
    "ສາຂາ ແຂວງອຸດົມໄຊ",
    "ໜ່ວຍບໍລິການ ແຂວງບໍ່ແກ້ວ",
    "ໜ່ວຍບໍລິການ ແຂວງຫຼວງນ້ຳທາ",
    "ໜ່ວຍບໍລິການ ແຂວງຜົ້ງສາລີ",
    "ສາຂາ ນະຄອນຫຼວງວຽງຈັນ",
    "ສາຂາ ແຂວງໄຊສົມບູນ",
];
/** HRM work location -> Timer branch. Same as ssmi-service/src/features/timer/hrm-user.ts (timerBranch). */
function timerBranchOf(workLocationLo) {
    var _a;
    let b = (0, stock_1.normalizeLao)(String(workLocationLo !== null && workLocationLo !== void 0 ? workLocationLo : "")).replace(/^ແຂວງ/, "").trim();
    if (b === "ນະຄອນຫຼວງພະບາງ")
        b = "ຫຼວງພະບາງ";
    if (!b)
        return "";
    return (_a = TIMER_BRANCHES.find((t) => t.includes(b))) !== null && _a !== void 0 ? _a : b;
}
/** The Admin SDK app for the Timer project, created on first use. */
let timerApp;
function timerAuth() {
    timerApp !== null && timerApp !== void 0 ? timerApp : (timerApp = admin.initializeApp({ projectId: TIMER_PROJECT, serviceAccountId: TIMER_SIGNER }, "timer"));
    return (0, auth_1.getAuth)(timerApp);
}
/**
 * HRM role flags -> Timer rights. manageTimer includes every other right; admin view (read-only
 * Admin) reads every branch, so it includes "all". Same as ssmi-service features/timer/hrm-user.ts.
 */
function timerPermsOf(role) {
    const manage = role.manageTimer === true;
    const view = manage || role.accessAdmin === true;
    const timer = manage || role.accessTimer === true;
    const all = view || role.seeAllDepartment === true;
    return { role: manage ? "admin" : view ? "viewer" : "user", timer, all, view };
}
/**
 * Custom token for the Timer project. The client calls it after the portal sign-in and again
 * whenever its Timer claims no longer match HRM (role or branch changed).
 */
exports.timerToken = (0, https_1.onCall)({ region: REGION, cors: CORS, invoker: "public" }, async (req) => {
    var _a, _b, _c, _d, _e;
    const uid = (_a = req.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid)
        throw new https_1.HttpsError("unauthenticated", "ກະລຸນາເຂົ້າສູ່ລະບົບ");
    const db = admin.firestore();
    const emp = (await db.doc(`employees/${uid}`).get()).data();
    if (!(emp === null || emp === void 0 ? void 0 : emp.rolesUid) || emp.resignedAt)
        throw new https_1.HttpsError("permission-denied", "ບໍ່ພົບຂໍ້ມູນພະນັກງານໃນ HRM");
    const role = ((_c = (_b = (await db.doc(`roles/${emp.rolesUid}`).get()).data()) === null || _b === void 0 ? void 0 : _b.role) !== null && _c !== void 0 ? _c : {});
    const perms = timerPermsOf(role);
    if (!perms.timer && !perms.view) {
        throw new https_1.HttpsError("permission-denied", "Role ໃນ HRM ບໍ່ມີສິດລະບົບຈັບເວລາ (accessTimer / accessAdmin)");
    }
    const email = String(emp.email || ((_d = req.auth) === null || _d === void 0 ? void 0 : _d.token.email) || "").toLowerCase();
    if (!email)
        throw new https_1.HttpsError("failed-precondition", "ບໍ່ພົບອີເມວຂອງພະນັກງານ");
    const name = [emp.firstNameLo, emp.lastNameLo].filter(Boolean).join(" ") ||
        [emp.firstNameEn, emp.lastNameEn].filter(Boolean).join(" ") ||
        email;
    const claims = Object.assign(Object.assign({}, perms), { branch: timerBranchOf((_e = emp.workLocation) === null || _e === void 0 ? void 0 : _e.nameLo), email, name: name.slice(0, 100) });
    try {
        // Same uid as the portal account, so one person is one Timer user.
        const token = await timerAuth().createCustomToken(uid, claims);
        return { token, claims };
    }
    catch (e) {
        console.error("timerToken: signing failed (missing Token Creator role?)", e);
        throw new https_1.HttpsError("internal", "ສ້າງ token ຂອງລະບົບຈັບເວລາບໍ່ສຳເລັດ");
    }
});
//# sourceMappingURL=timer.js.map