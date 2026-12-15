// =========================================================================
// SSMI Stock — warehouse withdraw / restock / approval (replaces the old
// Google Sheets + Apps Script backend).
//
// Data (Firestore, project hrm-ssmi):
//   stock_products/{branch}__{code}   product per branch, `stock` is a number
//   stock_requests/{REQ-xxxxxx|ADD-xxxxxx}
//   stock_logs/{auto}                 audit trail (was sheet SystemLogs)
//   stock_feedback/{auto}
//
// Clients only READ (firestore.rules). Every write goes through the callables
// below, which derive the caller's Stock identity from HRM:
//   employees/{uid}.rolesUid -> roles/{id}.role.{accessStock, stock* flags, stockScope}
// (old roles with only `stockRole` are mapped to flags — see LEGACY_STOCK_ROLES)
// and move stock inside transactions, so a quantity can never go negative or
// be applied twice.
// =========================================================================

import { randomUUID } from "crypto";
import * as admin from "firebase-admin";
import { getDownloadURL, getStorage } from "firebase-admin/storage";
import { CallableRequest, HttpsError, onCall } from "firebase-functions/v2/https";
import { onSchedule } from "firebase-functions/v2/scheduler";
import { COLORS, detailRow, escapeHtml, renderEmailShell } from "./email/layout";
import { sendResendEmail } from "./email/resend";

const REGION = "asia-southeast1";
const TZ = "Asia/Vientiane";

/** The React portal (Vite dev server + hosting). */
const STOCK_CORS: Array<string | RegExp> = [
  // Any local dev port (Vite moves to 5174, 5175… when 5173 is taken).
  /^http:\/\/(localhost|127\.0\.0\.1):\d+$/,
  /^https:\/\/.*\.web\.app$/,
  /^https:\/\/.*\.firebaseapp\.com$/,
  /^https:\/\/([a-z0-9-]+\.)*ssmilaos\.com$/,
];
const CALLABLE = { region: REGION, cors: STOCK_CORS, invoker: "public" as const };

/** Where email links send people. Set STOCK_PORTAL_URL in functions/.env. */
const stockPortalUrl = () => (process.env.STOCK_PORTAL_URL || "https://service.ssmilaos.com") + "/stock";

// ---- Stock permissions (multi-select flags in the HRM role form) ---------
// Must match HRM-System-SSMI/frontend/src/types/role.ts (STOCK_PERM_OPTIONS,
// STOCK_SCOPE_OPTIONS, LEGACY_STOCK_ROLES) and ssmi-service features/stock/hrm-user.ts.
export const STOCK_PERMS = [
  "stockWithdraw", // ເບີກໄດ້
  "stockApproveHead", // ອະນຸມັດຂັ້ນຫົວໜ້າ (+ email ຄຳຂໍໃໝ່)
  "stockApproveWarehouse", // ອະນຸມັດຂັ້ນສາງ = ຕັດສະຕັອກ (+ email)
  "stockApproveAll", // ອະນຸມັດທຸກຂັ້ນ ທຸກສາຂາ + ຂ້າມເດືອນ
  "stockRestock", // ຮັບເຂົ້າ (ຂໍຮັບສິນຄ້າເຂົ້າສາງ)
  "stockEditProduct", // ເພີ່ມ/ແກ້ສິນຄ້າ (ຊື່/ໝວດ/ຫົວໜ່ວຍ/ຮູບ)
  "stockEditQty", // ແກ້ຈຳນວນສະຕັອກໂດຍກົງ
  "stockReport", // Dashboard / Report
  "stockLogs", // System Logs
] as const;
export type StockPerm = (typeof STOCK_PERMS)[number];
/** What requests/products a user sees. department = own department at LPB, whole branch elsewhere. */
export const STOCK_SCOPES = ["own", "department", "branch", "all"] as const;
export type StockScope = (typeof STOCK_SCOPES)[number];

/** Old single-choice `role.stockRole` (before the flags) -> flags + scope. */
const LEGACY_STOCK_ROLES: Record<string, { perms: StockPerm[]; scope: StockScope }> = {
  Staff: { perms: ["stockWithdraw"], scope: "own" },
  Head: { perms: ["stockWithdraw", "stockApproveHead"], scope: "department" },
  Warehouse: { perms: ["stockWithdraw", "stockApproveWarehouse", "stockRestock", "stockEditProduct", "stockReport"], scope: "branch" },
  Admin: {
    perms: ["stockWithdraw", "stockApproveAll", "stockRestock", "stockEditProduct", "stockEditQty", "stockReport", "stockLogs"],
    scope: "all",
  },
  IT: { perms: ["stockApproveAll", "stockReport", "stockLogs"], scope: "all" },
  Audit: { perms: ["stockReport"], scope: "all" },
};

const isScope = (v: unknown): v is StockScope => typeof v === "string" && (STOCK_SCOPES as readonly string[]).includes(v);

/**
 * Stock flags of an HRM role, or null without Stock access. Roles saved with the new
 * form have flags (+ stockScope); older ones only `stockRole`, mapped via LEGACY_STOCK_ROLES.
 * `who` keeps the old per-person rules of legacy roles (LPB HR Head / LPB Warehouse saw every branch).
 */
export function resolveStockAccess(role: Record<string, unknown>, who: { branch: string; department: string }) {
  if (role.accessStock !== true) return null;
  const hasFlags = STOCK_PERMS.some((k) => typeof role[k] === "boolean") || isScope(role.stockScope);
  const perms = Object.fromEntries(STOCK_PERMS.map((k) => [k, false])) as Record<StockPerm, boolean>;
  if (hasFlags) {
    for (const k of STOCK_PERMS) perms[k] = role[k] === true;
    // Roles saved before "ເພີ່ມ/ແກ້ສິນຄ້າ" was split from "ຮັບເຂົ້າ" keep editing until re-saved.
    if (typeof role.stockEditProduct !== "boolean") perms.stockEditProduct = perms.stockRestock;
    return { perms, scope: isScope(role.stockScope) ? role.stockScope : ("own" as StockScope), legacy: null };
  }
  const legacyName = String(role.stockRole ?? "");
  const legacy = LEGACY_STOCK_ROLES[legacyName];
  if (!legacy) return null;
  for (const k of legacy.perms) perms[k] = true;
  let scope = legacy.scope;
  if (isLPB(who.branch) && legacyName === "Warehouse") scope = "all";
  if (isLPB(who.branch) && legacyName === "Head" && who.department === HR_DEPT) {
    scope = "all";
    perms.stockReport = true;
  }
  return { perms, scope, legacy: legacyName };
}

// ---- Per-person Stock overrides (HRM "ສິດພິເສດລາຍຄົນ", 2026-12-03) -------
// permissionOverrides/{uid} = { grants, denies, stockScope } written by HRM (manageRole).
// Same logic as applyStockOverride in HRM-System-SSMI frontend/src/helpers/permissionOverrides.ts,
// functions/src/permission-overrides.ts and ssmi-service features/stock/hrm-user.ts — keep identical.
// No active stock entry -> the role is returned unchanged (old behaviour). Otherwise an old
// stockRole is turned into flags first; LPB Warehouse / LPB HR Head keep their old "all"
// (+ Report for HR Head) unless the override sets a scope itself.
type OverrideEntry = { expiresAt?: string | null };
export type StockOverride = {
  grants?: Record<string, OverrideEntry>;
  denies?: Record<string, OverrideEntry>;
  stockScope?: (OverrideEntry & { value?: string }) | null;
};
const STOCK_OVERRIDE_KEYS = ["accessStock", ...STOCK_PERMS] as string[];

const entryActive = (e: OverrideEntry | null | undefined, now: Date) => {
  if (!e) return false;
  if (!e.expiresAt) return true;
  const t = new Date(e.expiresAt).getTime();
  return Number.isFinite(t) && t > now.getTime();
};

export function applyStockOverride(
  role: Record<string, unknown>,
  ov: StockOverride | null | undefined,
  who: { branch: string; department: string },
  now: Date = new Date(),
): Record<string, unknown> {
  const grant = (k: string) => entryActive(ov?.grants?.[k], now);
  const deny = (k: string) => entryActive(ov?.denies?.[k], now);
  const touched = STOCK_OVERRIDE_KEYS.filter((k) => grant(k) || deny(k));
  const sc = ov?.stockScope;
  const scope = sc && entryActive(sc, now) && isScope(sc.value) ? sc.value : null;
  if (touched.length === 0 && !scope) return role;

  const out: Record<string, unknown> = { ...role };
  const hasFlags = STOCK_PERMS.some((k) => typeof role[k] === "boolean") || isScope(role.stockScope);
  if (!hasFlags) {
    // reuse resolveStockAccess so the LPB per-person widening of old roles is kept
    const legacy = resolveStockAccess(role, who);
    for (const k of STOCK_PERMS) out[k] = !!legacy?.perms[k];
    out.stockScope = legacy?.scope ?? "own";
    if (!legacy) out.accessStock = false;
  } else if (typeof role.stockEditProduct !== "boolean") {
    out.stockEditProduct = role.stockRestock === true;
  }
  delete out.stockRole;

  for (const k of touched) {
    if (deny(k)) out[k] = false;
    else if (grant(k)) out[k] = true;
  }
  if (scope) out.stockScope = scope;
  if (!isScope(out.stockScope)) out.stockScope = "own";
  if (!deny("accessStock") && STOCK_PERMS.some((k) => grant(k) && out[k] === true)) out.accessStock = true;
  return out;
}

/** HRM override doc of `uid`; any read error -> null (= role only, the old behaviour). */
async function stockOverrideOf(uid: string): Promise<StockOverride | null> {
  try {
    const snap = await db().doc(`permissionOverrides/${uid}`).get();
    return snap.exists ? (snap.data() as StockOverride) : null;
  } catch (err) {
    console.warn("[stock] permissionOverrides read failed — role only:", uid, err);
    return null;
  }
}

// Department names are HRM's (employees.department.department).
const HR_DEPT = "ພະແນກບໍລິຫານ ແລະ ບຸກຄະລາກອນ";
const CLEANING_DEPT = "ແມ່ບ້ານ";
const PENDING = ["Pending Head", "Pending Head (Restock)", "Pending Warehouse"];

const db = () => admin.firestore();
const products = () => db().collection("stock_products");
const requests = () => db().collection("stock_requests");

// ------------------------------------------------------------------ identity

export interface StockUser {
  uid: string;
  email: string;
  name: string;
  /** Label for logs: HRM role name (or the old stockRole). */
  role: string;
  perms: Record<StockPerm, boolean>;
  scope: StockScope;
  /** HRM role.isIT, read from the role itself (not overridable). Only IT may cancel requests. */
  isIT: boolean;
  department: string;
  branch: string;
}

type HrmEmployee = {
  email?: string;
  firstNameLo?: string;
  lastNameLo?: string;
  rolesUid?: string;
  resignedAt?: unknown;
  department?: { department?: string };
  workLocation?: { nameLo?: string };
};

/**
 * Lao spelling variants found in HRM: "ນໍ້າ" (ໍ + ້ + າ) -> "ນ້ຳ" (້ + ຳ), "ໍາ" -> "ຳ".
 * Same as ssmi-portal-react/src/lib/hrm-names.ts.
 */
export const normalizeLao = (s: string) =>
  s.replace(/ໍ້າ/g, "້ຳ").replace(/ໍາ/g, "ຳ").replace(/\s+/g, " ").trim();

/** HRM work location ("ແຂວງຫຼວງພະບາງ", "ຫຼວງນໍ້າທາ") -> Stock branch ("ຫຼວງພະບາງ", "ຫຼວງນ້ຳທາ"). */
export const stockBranchOf = (e: HrmEmployee) => {
  const b = normalizeLao(String(e.workLocation?.nameLo ?? "")).replace(/^ແຂວງ/, "").trim();
  return b === "ນະຄອນຫຼວງພະບາງ" ? "ຫຼວງພະບາງ" : b;
};
const departmentOf = (e: HrmEmployee) => normalizeLao(String(e.department?.department ?? ""));
export const isLPB = (b: string) => b.trim().toUpperCase() === "LPB" || b.includes("ຫຼວງພະບາງ");
const fullName = (e: HrmEmployee) => [e.firstNameLo, e.lastNameLo].filter(Boolean).join(" ");

async function stockUserOf(req: CallableRequest): Promise<StockUser> {
  const uid = req.auth?.uid;
  if (!uid) throw new HttpsError("unauthenticated", "ກະລຸນາເຂົ້າສູ່ລະບົບ");
  const emp = (await db().doc(`employees/${uid}`).get()).data() as HrmEmployee | undefined;
  if (!emp?.rolesUid || emp.resignedAt) throw new HttpsError("permission-denied", "ບໍ່ພົບຂໍ້ມູນພະນັກງານໃນ HRM");
  const roleDoc = (await db().doc(`roles/${emp.rolesUid}`).get()).data() ?? {};
  const department = departmentOf(emp);
  const branch = stockBranchOf(emp);
  // role + HRM per-person override (ສິດພິເສດລາຍຄົນ)
  const role = applyStockOverride((roleDoc.role ?? {}) as Record<string, unknown>, await stockOverrideOf(uid), {
    branch,
    department,
  });
  const access = resolveStockAccess(role, { branch, department });
  if (!access) throw new HttpsError("permission-denied", "Role ໃນ HRM ບໍ່ມີສິດລະບົບສາງ (accessStock)");
  const email = String(emp.email || req.auth?.token.email || "").toLowerCase();
  return {
    uid,
    email,
    name: fullName(emp) || email,
    role: access.legacy ?? String(roleDoc.name ?? "-"),
    perms: access.perms,
    scope: access.scope,
    isIT: (roleDoc.role as Record<string, unknown> | undefined)?.isIT === true,
    department,
    branch,
  };
}

/** Scope "all" may act for another branch (was: Admin / IT / LPB warehouse). */
const canPickBranch = (u: StockUser) => u.scope === "all" || u.perms.stockApproveAll;

function targetBranch(u: StockUser, requested: unknown): string {
  const b = typeof requested === "string" ? requested.trim() : "";
  if (!b || b === "all" || b === u.branch) return u.branch;
  if (!canPickBranch(u)) throw new HttpsError("permission-denied", "ທ່ານບໍ່ມີສິດເຮັດລາຍການຂອງສາຂານີ້");
  return b;
}

// ------------------------------------------------------------------ helpers

export const productDocId = (branch: string, code: string) => `${branch}__${code}`.replace(/\//g, "_");

function vientiane(d = new Date()) {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    }).formatToParts(d).map((x) => [x.type, x.value]),
  );
  const hour = p.hour === "24" ? "00" : p.hour;
  return {
    sheet: `${p.year}-${p.month}-${p.day} ${hour}:${p.minute}:${p.second}`,
    human: `${p.day}/${p.month}/${p.year} ${hour}:${p.minute}:${p.second}`,
    month: Number(p.month),
    year: Number(p.year),
  };
}

interface Item { id: string; name: string; unit: string; qty: number; category?: string }

/**
 * Name / unit / category come from the product docs, not from the client, so a request can't
 * show approvers a different item than the one whose stock it moves. Throws if any is missing.
 */
async function itemsFromProducts(items: Item[], branch: string): Promise<Item[]> {
  const snaps = await db().getAll(...items.map((i) => products().doc(productDocId(branch, i.id))));
  const missing = items.filter((_, n) => !snaps[n].exists).map((i) => i.name || i.id);
  if (missing.length) throw new HttpsError("failed-precondition", `ບໍ່ພົບສິນຄ້າໃນສາຂາ ${branch}: ${missing.join(", ")}`);
  return items.map((i, n) => {
    const p = snaps[n].data()!;
    return {
      id: i.id,
      name: String(p.name ?? i.id).slice(0, 200),
      unit: String(p.unit ?? "").slice(0, 50),
      qty: i.qty,
      ...(p.category ? { category: String(p.category).slice(0, 100) } : {}),
    };
  });
}

/** Product photo: an https URL (Firebase Storage) or a bare Google Drive file id (old data). */
function cleanImage(v: unknown): string {
  const s = str(v, 1000).trim();
  if (!s || /^https:\/\//i.test(s) || /^[A-Za-z0-9_-]{10,200}$/.test(s)) return s;
  throw new HttpsError("invalid-argument", "ລິ້ງຮູບບໍ່ຖືກຕ້ອງ");
}

function cleanItems(raw: unknown): Item[] {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > 100) {
    throw new HttpsError("invalid-argument", "ລາຍການສິນຄ້າບໍ່ຖືກຕ້ອງ");
  }
  return raw.map((r) => {
    const i = r as Record<string, unknown>;
    const qty = Number(i.qty);
    if (!i.id || !Number.isInteger(qty) || qty <= 0) {
      throw new HttpsError("invalid-argument", "ຈຳນວນສິນຄ້າຕ້ອງເປັນຈຳນວນເຕັມຫຼາຍກວ່າ 0");
    }
    return {
      id: String(i.id).slice(0, 100),
      name: String(i.name ?? "").slice(0, 200),
      unit: String(i.unit ?? "").slice(0, 50),
      qty,
      ...(i.category ? { category: String(i.category).slice(0, 100) } : {}),
    };
  });
}

async function newReqId(prefix: "REQ" | "ADD") {
  for (let n = 0; n < 10; n++) {
    const id = `${prefix}-${Math.floor(100000 + Math.random() * 900000)}`;
    if (!(await requests().doc(id).get()).exists) return id;
  }
  throw new HttpsError("internal", "ສ້າງເລກທີ່ບໍ່ສຳເລັດ ກະລຸນາລອງໃໝ່");
}

const str = (v: unknown, max = 500) => String(v ?? "").slice(0, max);

async function writeLog(u: Partial<StockUser> | null, action: string, details: string, refId = "-", extra: Record<string, unknown> = {}) {
  try {
    await db().collection("stock_logs").add({
      ts: Date.now(),
      at: admin.firestore.FieldValue.serverTimestamp(),
      user: u?.name ?? "System",
      email: u?.email ?? "",
      role: u?.role ?? "-",
      department: u?.department ?? "-",
      branch: u?.branch ?? "-",
      action,
      details: str(details, 2000),
      refId,
      ...extra,
    });
  } catch (e) {
    console.error("[stock] log failed", e);
  }
}

// ------------------------------------------------------------------ email

/** Who gets the email for a stage. Legacy roles: Head -> head stage, Warehouse -> warehouse stage. */
const NOTIFY = {
  head: { perm: "stockApproveHead", legacy: "Head" },
  warehouse: { perm: "stockApproveWarehouse", legacy: "Warehouse" },
} as const;
type NotifyStage = keyof typeof NOTIFY;

/** HRM employees who approve this stage in `branch` (optionally one department). */
async function recipients(stage: NotifyStage, branch: string, department: string | null): Promise<string[]> {
  const { perm, legacy } = NOTIFY[stage];
  const [byFlag, byLegacy] = await Promise.all([
    db().collection("roles").where(`role.${perm}`, "==", true).get(),
    db().collection("roles").where("role.stockRole", "==", legacy).get(),
  ]);
  const roleIds = new Set<string>();
  for (const d of [...byFlag.docs, ...byLegacy.docs]) {
    // stage approval is the same for everyone in a role (the per-person legacy rules only widen the scope)
    const access = resolveStockAccess((d.data().role ?? {}) as Record<string, unknown>, { branch: "", department: "" });
    if (access?.perms[perm]) roleIds.add(d.id);
  }
  const ids = [...roleIds];
  const out = new Set<string>();
  for (let i = 0; i < ids.length; i += 30) {
    const snap = await db().collection("employees").where("rolesUid", "in", ids.slice(i, i + 30)).get();
    for (const d of snap.docs) {
      const e = d.data() as HrmEmployee;
      if (e.resignedAt || !e.email || stockBranchOf(e) !== branch) continue;
      if (department && departmentOf(e) !== department) continue;
      out.add(e.email.toLowerCase());
    }
  }

  // Per-person overrides can add or remove this stage for someone, whatever their role says.
  try {
    const ovSnap = await db().collection("permissionOverrides").get();
    for (const ovDoc of ovSnap.docs) {
      const ov = ovDoc.data() as StockOverride;
      const e = (await db().doc(`employees/${ovDoc.id}`).get()).data() as HrmEmployee | undefined;
      if (!e?.email || !e.rolesUid) continue;
      const who = { branch: stockBranchOf(e), department: departmentOf(e) };
      const baseRole = ((await db().doc(`roles/${e.rolesUid}`).get()).data()?.role ?? {}) as Record<string, unknown>;
      const role = applyStockOverride(baseRole, ov, who);
      if (role === baseRole) continue; // no stock override -> role decided above
      const email = e.email.toLowerCase();
      const inScope = !e.resignedAt && who.branch === branch && (!department || who.department === department);
      if (inScope && resolveStockAccess(role, who)?.perms[perm]) out.add(email);
      else out.delete(email);
    }
  } catch (err) {
    console.warn("[stock] override recipients skipped:", err);
  }
  return [...out];
}

async function notify(stage: NotifyStage, branch: string, department: string | null, title: string, lead: string, reqId: string, items: Item[], by: string) {
  const to = await recipients(stage, branch, department);
  const html = renderEmailShell({
    title,
    lead,
    accent: COLORS.brand,
    detailRows:
      detailRow("ເລກທີ່", escapeHtml(reqId)) +
      detailRow("ສາຂາ", escapeHtml(branch)) +
      detailRow("ຜູ້ຂໍ", escapeHtml(by)) +
      detailRow("ລາຍການ", items.map((i) => `${escapeHtml(i.name)} × ${i.qty}`).join("<br>")),
    ctaLabel: "ເປີດລະບົບສາງ",
    ctaUrl: stockPortalUrl(),
  });
  await sendResendEmail({ to, subject: `[SSMI Stock - ${branch}] ${title}: ${reqId}`, html, tag: `stock-${stage}` });
}

// ------------------------------------------------------------------ callables

/** stockWithdraw: ask to withdraw items (stock is cut when the warehouse approves). */
export const stockCreateRequest = onCall(CALLABLE, async (req) => {
  const u = await stockUserOf(req);
  if (!u.perms.stockWithdraw) throw new HttpsError("permission-denied", "ທ່ານບໍ່ມີສິດເບີກສິນຄ້າ");
  const branch = targetBranch(u, req.data?.targetBranch);
  const items = await itemsFromProducts(cleanItems(req.data?.items), branch);

  const reqId = await newReqId("REQ");
  const t = vientiane();
  // ແມ່ບ້ານ ສາຂາຫຼວງພະບາງ: ບໍ່ຕ້ອງລໍຫົວໜ້າ — ຂັ້ນຫົວໜ້າອະນຸມັດອັດຕະໂນມັດ, ໄປລໍສາງຈ່າຍເລີຍ
  const autoHead = isLPB(branch) && u.department === CLEANING_DEPT;
  await requests().doc(reqId).set({
    req_id: reqId,
    type: "withdraw",
    status: autoHead ? "Pending Warehouse" : "Pending Head",
    branch,
    department: u.department,
    requester: u.name,
    requesterUid: u.uid,
    requesterEmail: u.email,
    items,
    head_comment: autoHead ? `[Auto] ${t.human} | ແມ່ບ້ານ ຫຼວງພະບາງ: ອະນຸມັດຂັ້ນຫົວໜ້າອັດຕະໂນມັດ` : "",
    wh_comment: "",
    proofUrls: [],
    date: t.sheet,
    ts: Date.now(),
    month: t.month,
    year: t.year,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  await writeLog(u, "Create Request", `Requested: ${items.map((i) => `${i.name} (${i.qty})`).join(", ")}`, reqId);

  if (autoHead) {
    await writeLog(u, "Head Action", "Decision: Approve (Auto — ແມ່ບ້ານ ຫຼວງພະບາງ)", reqId);
    await notify("warehouse", branch, null, "ຄຳຂໍເບີກໃໝ່ ລໍຖ້າສາງຈ່າຍ", `${u.name} (${u.department}) ຂໍເບີກສິນຄ້າ (ຂັ້ນຫົວໜ້າອະນຸມັດອັດຕະໂນມັດ)`, reqId, items, u.name);
    return { success: true, reqId };
  }
  const dept = isLPB(branch) ? (u.department === CLEANING_DEPT ? HR_DEPT : u.department) : null;
  await notify("head", branch, dept, "ຄຳຂໍເບີກໃໝ່", `${u.name} (${u.department}) ຂໍເບີກສິນຄ້າ ລໍຖ້າຫົວໜ້າອະນຸມັດ`, reqId, items, u.name);
  return { success: true, reqId };
});

/** stockRestock: ask to add stock (applied when a Head approves). `images`: JPEG data URLs. */
export const stockRestock = onCall({ ...CALLABLE, memory: "512MiB" }, async (req) => {
  const u = await stockUserOf(req);
  if (!u.perms.stockRestock) throw new HttpsError("permission-denied", "ທ່ານບໍ່ມີສິດຮັບສິນຄ້າເຂົ້າສາງ");
  const branch = targetBranch(u, req.data?.targetBranch);
  const items = await itemsFromProducts(cleanItems(req.data?.items), branch);

  const reqId = await newReqId("ADD");
  const images: unknown[] = Array.isArray(req.data?.images) ? req.data.images.slice(0, 10) : [];
  const proofUrls: string[] = [];
  let warning = "";
  for (const [n, img] of images.entries()) {
    const m = typeof img === "string" ? img.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/) : null;
    if (!m || m[2].length > 4_000_000) {
      warning = "ບາງຮູບບໍ່ສາມາດບັນທຶກໄດ້";
      continue;
    }
    try {
      const ext = m[1] === "image/jpeg" ? "jpg" : m[1].split("/")[1];
      const file = getStorage().bucket().file(`stock-proofs/${reqId}/${randomUUID()}.${ext}`);
      await file.save(Buffer.from(m[2], "base64"), {
        contentType: m[1],
        resumable: false,
        metadata: { cacheControl: "public, max-age=31536000", metadata: { firebaseStorageDownloadTokens: randomUUID(), photo: String(n + 1) } },
      });
      proofUrls.push(await getDownloadURL(file));
    } catch (e) {
      console.error("[stock] proof upload failed", e);
      warning = "ບາງຮູບບໍ່ສາມາດບັນທຶກໄດ້";
    }
  }

  const t = vientiane();
  await requests().doc(reqId).set({
    req_id: reqId,
    type: "restock",
    status: "Pending Head (Restock)",
    branch,
    department: "Warehouse",
    requester: u.name,
    requesterUid: u.uid,
    requesterEmail: u.email,
    items,
    head_comment: "",
    wh_comment: "",
    proofUrls,
    date: t.sheet,
    ts: Date.now(),
    month: t.month,
    year: t.year,
    createdAt: admin.firestore.FieldValue.serverTimestamp(),
  });
  await writeLog(u, "Request Restock", `Requested Restock: ${items.map((i) => `${i.name} (+${i.qty})`).join(", ")} [${proofUrls.length} Photos]`, reqId);
  await notify("head", branch, isLPB(branch) ? HR_DEPT : null, "ຄຳຂໍຮັບເຂົ້າສາງໃໝ່", `${u.name} (Warehouse) ຂໍຮັບສິນຄ້າເຂົ້າສາງ ລໍຖ້າຫົວໜ້າອະນຸມັດ`, reqId, items, u.name);
  return { success: true, reqId, warning };
});

/** Head / Warehouse decision. The stage is taken from the request's status, not from the client. */
export const stockDecide = onCall(CALLABLE, async (req) => {
  const u = await stockUserOf(req);
  const reqId = str(req.data?.reqId, 50);
  const decision = req.data?.decision === "Approve" ? "Approve" : req.data?.decision === "Reject" ? "Reject" : null;
  if (!reqId || !decision) throw new HttpsError("invalid-argument", "ຂໍ້ມູນບໍ່ຄົບ");
  const comment = str(req.data?.comment, 1000).trim();
  const t = vientiane();
  const finalComment = `[By ${u.name}] ${t.human}${comment ? " | " + comment : ""}`;

  const result = await db().runTransaction(async (tx) => {
    const ref = requests().doc(reqId);
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "ບໍ່ພົບລາຍການ");
    const r = snap.data()!;
    const status = String(r.status);
    if (!PENDING.includes(status)) throw new HttpsError("failed-precondition", "ລາຍການນີ້ໄດ້ຮັບການດຳເນີນການໄປແລ້ວ");

    const stage = status.startsWith("Pending Head") ? "head" : "warehouse";
    const restock = status.includes("Restock");
    const branch = String(r.branch);
    const reqDept = String(r.department ?? "").trim();
    const superUser = u.perms.stockApproveAll;

    let allowed = superUser;
    if (!allowed && stage === "head" && u.perms.stockApproveHead && branch === u.branch) {
      if (!isLPB(u.branch)) allowed = true;
      else if (u.department === HR_DEPT) allowed = reqDept === HR_DEPT || reqDept === CLEANING_DEPT || restock;
      else allowed = reqDept === u.department;
    }
    if (!allowed && stage === "warehouse" && u.perms.stockApproveWarehouse && branch === u.branch) allowed = true;
    if (!allowed) {
      return { denied: true as const };
    }
    if (stage === "warehouse" && decision === "Approve" && !superUser && (Number(r.month) !== t.month || Number(r.year) !== t.year)) {
      throw new HttpsError("failed-precondition", "ບໍ່ສາມາດອະນຸມັດບິນຂ້າມເດືອນໄດ້");
    }

    const items = (r.items ?? []) as Item[];
    const moves = (stage === "head" && restock) || stage === "warehouse" ? decision === "Approve" : false;
    const sign = stage === "head" ? 1 : -1; // head approves restock (+), warehouse dispatches (-)

    // All reads before writes (Firestore transaction rule).
    const prodRefs = moves ? items.map((i) => products().doc(productDocId(branch, i.id))) : [];
    const prodSnaps = prodRefs.length ? await tx.getAll(...prodRefs) : [];
    if (moves) {
      const failed: string[] = [];
      prodSnaps.forEach((p, n) => {
        if (!p.exists) failed.push(`${items[n].name} (ບໍ່ພົບສິນຄ້າ)`);
        else if (sign < 0 && Number(p.data()!.stock) < items[n].qty) failed.push(`${items[n].name} (ເຫຼືອ: ${p.data()!.stock})`);
      });
      if (failed.length) throw new HttpsError("failed-precondition", `ບໍ່ສາມາດອະນຸມັດໄດ້! ${failed.join(", ")}`);
      prodSnaps.forEach((p, n) =>
        tx.update(p.ref, {
          stock: Number(p.data()!.stock) + sign * items[n].qty,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }),
      );
    }

    const patch: Record<string, unknown> = { updatedAt: admin.firestore.FieldValue.serverTimestamp() };
    if (stage === "head") {
      patch.head_comment = finalComment;
      patch.status = decision === "Reject" ? "Rejected by Head" : restock ? "Restock" : "Pending Warehouse";
    } else {
      patch.wh_comment = finalComment;
      patch.status = decision === "Reject" ? "Rejected by Warehouse" : "Completed";
    }
    tx.update(ref, patch);
    return { denied: false as const, stage, restock, branch, items, requester: String(r.requester ?? "") };
  });

  if (result.denied) {
    await writeLog(u, "Unauthorized Action Attempt", `Tried to ${decision} request ${reqId}`, reqId);
    throw new HttpsError("permission-denied", "ທ່ານບໍ່ມີສິດອະນຸມັດລາຍການຂອງສາຂາ ຫຼື ພະແນກນີ້");
  }
  const label = result.stage === "head" ? "Head Action" : "Warehouse Action";
  await writeLog(u, label, `Decision: ${decision}, Comment: ${comment || "-"}`, reqId);
  if (result.stage === "head" && !result.restock && decision === "Approve") {
    await notify("warehouse", result.branch, null, "ຫົວໜ້າອະນຸມັດແລ້ວ ລໍຖ້າສາງຈ່າຍ", `ຄຳຂໍ ${reqId} ໄດ້ຮັບການອະນຸມັດຈາກຫົວໜ້າແລ້ວ`, reqId, result.items, result.requester);
  }
  return { success: true };
});

/**
 * Cancel a request (history page). Status becomes "Cancelled"; the old status is kept in
 * `cancelledFrom`. Only HRM role.isIT may cancel (any branch / month) — same rule as
 * cancelRight in ssmi-service permissions.ts:
 *  - still pending: nothing was moved yet, so stock is untouched.
 *  - "Completed" withdraw: the items go back into stock (+qty).
 *  - "Restock" (approved): the added items are taken out again (-qty); refused if the stock is already lower.
 */
export const stockCancel = onCall(CALLABLE, async (req) => {
  const u = await stockUserOf(req);
  const reqId = str(req.data?.reqId, 50);
  if (!reqId) throw new HttpsError("invalid-argument", "ຂໍ້ມູນບໍ່ຄົບ");
  const comment = str(req.data?.comment, 1000).trim();
  const t = vientiane();
  const note = `[Cancelled by ${u.name}] ${t.human}${comment ? " | " + comment : ""}`;

  const result = await db().runTransaction(async (tx) => {
    const ref = requests().doc(reqId);
    const snap = await tx.get(ref);
    if (!snap.exists) throw new HttpsError("not-found", "ບໍ່ພົບລາຍການ");
    const r = snap.data()!;
    const status = String(r.status);
    const branch = String(r.branch);

    let sign = 0; // stock change applied to each item
    if (status === "Completed") sign = 1;
    else if (status === "Restock") sign = -1;
    else if (!PENDING.includes(status)) throw new HttpsError("failed-precondition", "ລາຍການນີ້ຍົກເລີກບໍ່ໄດ້");
    if (!u.isIT) return { denied: true as const };

    const items = (r.items ?? []) as Item[];
    if (sign !== 0 && items.length) {
      // All reads before writes (Firestore transaction rule).
      const prodSnaps = await tx.getAll(...items.map((i) => products().doc(productDocId(branch, i.id))));
      const failed: string[] = [];
      prodSnaps.forEach((p, n) => {
        if (!p.exists) failed.push(`${items[n].name} (ບໍ່ພົບສິນຄ້າ)`);
        else if (sign < 0 && Number(p.data()!.stock) < items[n].qty) failed.push(`${items[n].name} (ເຫຼືອ: ${p.data()!.stock})`);
      });
      if (failed.length) throw new HttpsError("failed-precondition", `ບໍ່ສາມາດຍົກເລີກໄດ້! ${failed.join(", ")}`);
      prodSnaps.forEach((p, n) =>
        tx.update(p.ref, {
          stock: Number(p.data()!.stock) + sign * items[n].qty,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        }),
      );
    }
    tx.update(ref, {
      status: "Cancelled",
      cancelledFrom: status,
      cancel_comment: note,
      cancelledBy: u.name,
      cancelledByUid: u.uid,
      cancelledAt: admin.firestore.FieldValue.serverTimestamp(),
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    return { denied: false as const, status, sign, items };
  });

  if (result.denied) {
    await writeLog(u, "Unauthorized Action Attempt", `Tried to cancel request ${reqId}`, reqId);
    throw new HttpsError("permission-denied", "ທ່ານບໍ່ມີສິດຍົກເລີກລາຍການນີ້");
  }
  const moved = result.sign
    ? ` | Stock ${result.sign > 0 ? "returned" : "removed"}: ${result.items.map((i) => `${i.name} (${result.sign > 0 ? "+" : "-"}${i.qty})`).join(", ")}`
    : "";
  await writeLog(u, "Cancel Request", `Cancelled (was ${result.status}), Comment: ${comment || "-"}${moved}`, reqId);
  return { success: true };
});

/** stockEditProduct: create or edit a product (no quantity). stockEditQty: may also set stock. */
export const stockSaveProduct = onCall(CALLABLE, async (req) => {
  const u = await stockUserOf(req);
  if (!u.perms.stockEditProduct && !u.perms.stockEditQty) throw new HttpsError("permission-denied", "ທ່ານບໍ່ມີສິດແກ້ໄຂສິນຄ້າ");
  const d = (req.data ?? {}) as Record<string, unknown>;
  const code = str(d.id, 100).trim();
  const name = str(d.name, 200).trim();
  if (!code || !name) throw new HttpsError("invalid-argument", "ກະລຸນາໃສ່ລະຫັດ ແລະ ຊື່ສິນຄ້າ");
  const branch = targetBranch(u, d.branch);
  const ref = products().doc(productDocId(branch, code));
  const stock = Number(d.stock);
  const image = cleanImage(d.image);
  // Only "ແກ້ຈຳນວນສະຕັອກໂດຍກົງ" may set a quantity — on create too (otherwise a new product
  // starts at 0 and stock comes in through a restock request that a Head approves).
  const setStock = u.perms.stockEditQty && Number.isFinite(stock) && stock >= 0 ? Math.floor(stock) : null;

  const created = await db().runTransaction(async (tx) => {
    const snap = await tx.get(ref);
    const base = {
      id: code,
      name,
      category: str(d.category, 100).trim() || "General",
      unit: str(d.unit, 50).trim(),
      branch,
      image,
      updatedAt: admin.firestore.FieldValue.serverTimestamp(),
    };
    if (!snap.exists) {
      tx.set(ref, { ...base, stock: setStock ?? 0 });
      return true;
    }
    tx.update(ref, { ...base, ...(setStock !== null ? { stock: setStock } : {}) });
    return false;
  });
  await writeLog(u, created ? "Create Product" : "Edit Product", `${code} ${name} @ ${branch}${setStock !== null ? ` stock=${setStock}` : ""}`, code);
  return { success: true };
});

// ------------------------------------------------------------------ read scope

/**
 * What a Stock user may READ, as plain data for firestore.rules (`stock_users/{uid}`) and for the
 * portal, which builds its Firestore queries from it — so the scope logic lives only here.
 * Mirrors the portal's scopeData() / approvalRight():
 *  - seeAll: scope "all" or "ອະນຸມັດທຸກຂັ້ນ" (acts on every branch)
 *  - own requests always (by uid, or by name for requests imported from the old Sheets, which have no uid)
 *  - readBranch: scope "branch", report access, or department-level outside LPB (= the whole branch)
 *  - readDepts: department-level in LPB → own department (HR also: cleaning staff)
 *  - readRestock: LPB HR at department level → the branch's restock requests (as in stockDecide)
 *  - pendingWarehouse: warehouse approvers see their branch's requests waiting for the warehouse
 */
export function stockReadProfile(u: StockUser) {
  const seeAll = u.scope === "all" || u.perms.stockApproveAll;
  const lpb = isLPB(u.branch);
  const deptLevel = u.scope === "department" || u.perms.stockApproveHead;
  const readBranch = !seeAll && (u.scope === "branch" || u.perms.stockReport || (deptLevel && !lpb));
  const lpbDept = !seeAll && !readBranch && deptLevel && lpb;
  const hr = u.department === HR_DEPT;
  return {
    seeAll,
    branch: u.branch,
    name: u.name,
    readBranch,
    readDepts: lpbDept ? [u.department, ...(hr ? [CLEANING_DEPT] : [])] : [],
    readRestock: lpbDept && hr,
    pendingWarehouse: !seeAll && !readBranch && u.perms.stockApproveWarehouse,
  };
}

export type StockReadProfile = ReturnType<typeof stockReadProfile>;

/**
 * Called by the portal when Stock opens: refreshes `stock_users/{uid}` from the live HRM role,
 * then returns it. Firestore rules read this doc to allow only in-scope stock reads.
 */
export const stockSyncProfile = onCall(CALLABLE, async (req) => {
  const u = await stockUserOf(req);
  const profile = stockReadProfile(u);
  await db().doc(`stock_users/${u.uid}`).set({ ...profile, syncedAt: Date.now() });
  return { success: true, profile };
});

/**
 * UI-only events the portal may log itself. Everything that changes data (create, decide,
 * save product…) is logged by its own function above, so a client can't write a fake
 * "Head Action" / "Create Product" entry into the audit trail.
 */
const UI_LOG_ACTIONS = new Set(["Navigate", "View Request Details", "Print Report"]);

/** Fire-and-forget audit entries from the UI (navigation, report prints...). */
export const stockLogAction = onCall(CALLABLE, async (req) => {
  const u = await stockUserOf(req);
  const action = str(req.data?.action, 100);
  if (!UI_LOG_ACTIONS.has(action)) throw new HttpsError("invalid-argument", "Unknown log action");
  await writeLog(u, action, str(req.data?.details, 300), str(req.data?.refId, 50) || "-", { source: "ui" });
  return { success: true };
});

export const stockSubmitFeedback = onCall(CALLABLE, async (req) => {
  const u = await stockUserOf(req);
  await db().collection("stock_feedback").add({
    ts: Date.now(),
    user: u.name,
    email: u.email,
    role: u.role,
    department: u.department,
    branch: u.branch,
    context: str(req.data?.context, 200),
    rating: Math.max(0, Math.min(5, Number(req.data?.rating) || 0)),
    comment: str(req.data?.comment, 2000),
  });
  return { success: true };
});

/** 1st of each month: pending requests from earlier months are rejected (was done on every load in Apps Script). */
export const stockAutoRejectCrossMonth = onSchedule(
  { schedule: "5 0 1 * *", timeZone: TZ, region: REGION },
  async () => {
    const t = vientiane();
    const snap = await requests().where("status", "in", PENDING).get();
    const old = snap.docs.filter((d) => Number(d.data().year) * 12 + Number(d.data().month) < t.year * 12 + t.month);
    const note = `[System] ${t.human.slice(0, 10)} | ລະບົບປະຕິເສດອັດຕະໂນມັດເນື່ອງຈາກຂ້າມເດືອນ`;
    for (let i = 0; i < old.length; i += 400) {
      const batch = db().batch();
      for (const d of old.slice(i, i + 400)) {
        const r = d.data();
        batch.update(d.ref, {
          status: "Rejected by System",
          head_comment: r.head_comment || note,
          wh_comment: r.wh_comment || note,
          updatedAt: admin.firestore.FieldValue.serverTimestamp(),
        });
      }
      await batch.commit();
    }
    if (old.length) await writeLog(null, "Auto Reject", `Rejected ${old.length} cross-month pending request(s)`);
  },
);
