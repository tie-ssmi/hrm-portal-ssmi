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

import * as admin from "firebase-admin";
import { getAuth } from "firebase-admin/auth";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { normalizeLao } from "./stock";

const REGION = "asia-southeast1";
const TIMER_PROJECT = "customer-service-timer";
/** Signs the custom tokens (the Timer project's Admin SDK service account). */
const TIMER_SIGNER = `firebase-adminsdk-fbsvc@${TIMER_PROJECT}.iam.gserviceaccount.com`;

/** Same origins as the Stock callables (portal dev server + hosting). */
const CORS: Array<string | RegExp> = [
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
export function timerBranchOf(workLocationLo: unknown): string {
  let b = normalizeLao(String(workLocationLo ?? "")).replace(/^ແຂວງ/, "").trim();
  if (b === "ນະຄອນຫຼວງພະບາງ") b = "ຫຼວງພະບາງ";
  if (!b) return "";
  return TIMER_BRANCHES.find((t) => t.includes(b)) ?? b;
}

/** The Admin SDK app for the Timer project, created on first use. */
let timerApp: admin.app.App | undefined;
function timerAuth() {
  timerApp ??= admin.initializeApp({ projectId: TIMER_PROJECT, serviceAccountId: TIMER_SIGNER }, "timer");
  return getAuth(timerApp);
}

/**
 * HRM role flags -> Timer rights. manageTimer includes every other right; admin view (read-only
 * Admin) reads every branch, so it includes "all". Same as ssmi-service features/timer/hrm-user.ts.
 */
export function timerPermsOf(role: Record<string, unknown>) {
  const manage = role.manageTimer === true;
  const view = manage || role.accessAdmin === true;
  const timer = manage || role.accessTimer === true;
  const all = view || role.seeAllDepartment === true;
  return { role: manage ? "admin" : view ? "viewer" : "user", timer, all, view } as const;
}

type HrmEmployee = {
  email?: string;
  firstNameLo?: string;
  lastNameLo?: string;
  firstNameEn?: string;
  lastNameEn?: string;
  rolesUid?: string;
  resignedAt?: unknown;
  workLocation?: { nameLo?: string };
};

/**
 * Custom token for the Timer project. The client calls it after the portal sign-in and again
 * whenever its Timer claims no longer match HRM (role or branch changed).
 */
export const timerToken = onCall({ region: REGION, cors: CORS, invoker: "public" }, async (req) => {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "ກະລຸນາເຂົ້າສູ່ລະບົບ");
  const db = admin.firestore();
  const emp = (await db.doc(`employees/${uid}`).get()).data() as HrmEmployee | undefined;
  if (!emp?.rolesUid || emp.resignedAt) throw new HttpsError("permission-denied", "ບໍ່ພົບຂໍ້ມູນພະນັກງານໃນ HRM");
  const role = ((await db.doc(`roles/${emp.rolesUid}`).get()).data()?.role ?? {}) as Record<string, unknown>;
  const perms = timerPermsOf(role);
  if (!perms.timer && !perms.view) {
    throw new HttpsError("permission-denied", "Role ໃນ HRM ບໍ່ມີສິດລະບົບຈັບເວລາ (accessTimer / accessAdmin)");
  }

  const email = String(emp.email || req.auth?.token.email || "").toLowerCase();
  if (!email) throw new HttpsError("failed-precondition", "ບໍ່ພົບອີເມວຂອງພະນັກງານ");
  const name =
    [emp.firstNameLo, emp.lastNameLo].filter(Boolean).join(" ") ||
    [emp.firstNameEn, emp.lastNameEn].filter(Boolean).join(" ") ||
    email;
  const claims = { ...perms, branch: timerBranchOf(emp.workLocation?.nameLo), email, name: name.slice(0, 100) };

  try {
    // Same uid as the portal account, so one person is one Timer user.
    const token = await timerAuth().createCustomToken(uid, claims);
    return { token, claims };
  } catch (e) {
    console.error("timerToken: signing failed (missing Token Creator role?)", e);
    throw new HttpsError("internal", "ສ້າງ token ຂອງລະບົບຈັບເວລາບໍ່ສຳເລັດ");
  }
});
