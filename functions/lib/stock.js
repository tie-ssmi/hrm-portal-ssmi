"use strict";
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
exports.stockAutoRejectCrossMonth = exports.stockSubmitFeedback = exports.stockLogAction = exports.stockSyncProfile = exports.stockSaveProduct = exports.stockCancel = exports.stockDecide = exports.stockRestock = exports.stockCreateRequest = exports.productDocId = exports.isLPB = exports.stockBranchOf = exports.normalizeLao = exports.STOCK_SCOPES = exports.STOCK_PERMS = void 0;
exports.resolveStockAccess = resolveStockAccess;
exports.applyStockOverride = applyStockOverride;
exports.stockReadProfile = stockReadProfile;
const crypto_1 = require("crypto");
const admin = __importStar(require("firebase-admin"));
const storage_1 = require("firebase-admin/storage");
const https_1 = require("firebase-functions/v2/https");
const scheduler_1 = require("firebase-functions/v2/scheduler");
const layout_1 = require("./email/layout");
const resend_1 = require("./email/resend");
const REGION = "asia-southeast1";
const TZ = "Asia/Vientiane";
/** The React portal (Vite dev server + hosting). */
const STOCK_CORS = [
    // Any local dev port (Vite moves to 5174, 5175… when 5173 is taken).
    /^http:\/\/(localhost|127\.0\.0\.1):\d+$/,
    /^https:\/\/.*\.web\.app$/,
    /^https:\/\/.*\.firebaseapp\.com$/,
    /^https:\/\/([a-z0-9-]+\.)*ssmilaos\.com$/,
];
const CALLABLE = { region: REGION, cors: STOCK_CORS, invoker: "public" };
/** Where email links send people. Set STOCK_PORTAL_URL in functions/.env. */
const stockPortalUrl = () => (process.env.STOCK_PORTAL_URL || "https://hrmapp.ssmilaos.com") + "/stock";
// ---- Stock permissions (multi-select flags in the HRM role form) ---------
// Must match HRM-System-SSMI/frontend/src/types/role.ts (STOCK_PERM_OPTIONS,
// STOCK_SCOPE_OPTIONS, LEGACY_STOCK_ROLES) and ssmi-service features/stock/hrm-user.ts.
exports.STOCK_PERMS = [
    "stockWithdraw", // ເບີກໄດ້
    "stockApproveHead", // ອະນຸມັດຂັ້ນຫົວໜ້າ (+ email ຄຳຂໍໃໝ່)
    "stockApproveWarehouse", // ອະນຸມັດຂັ້ນສາງ = ຕັດສະຕັອກ (+ email)
    "stockApproveAll", // ອະນຸມັດທຸກຂັ້ນ ທຸກສາຂາ + ຂ້າມເດືອນ
    "stockRestock", // ຮັບເຂົ້າ (ຂໍຮັບສິນຄ້າເຂົ້າສາງ)
    "stockEditProduct", // ເພີ່ມ/ແກ້ສິນຄ້າ (ຊື່/ໝວດ/ຫົວໜ່ວຍ/ຮູບ)
    "stockEditQty", // ແກ້ຈຳນວນສະຕັອກໂດຍກົງ
    "stockReport", // Dashboard / Report
    "stockLogs", // System Logs
];
/** What requests/products a user sees. department = own department at LPB, whole branch elsewhere. */
exports.STOCK_SCOPES = ["own", "department", "branch", "all"];
/** Old single-choice `role.stockRole` (before the flags) -> flags + scope. */
const LEGACY_STOCK_ROLES = {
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
const isScope = (v) => typeof v === "string" && exports.STOCK_SCOPES.includes(v);
/**
 * Stock flags of an HRM role, or null without Stock access. Roles saved with the new
 * form have flags (+ stockScope); older ones only `stockRole`, mapped via LEGACY_STOCK_ROLES.
 * `who` keeps the old per-person rules of legacy roles (LPB HR Head / LPB Warehouse saw every branch).
 */
function resolveStockAccess(role, who) {
    var _a;
    if (role.accessStock !== true)
        return null;
    const hasFlags = exports.STOCK_PERMS.some((k) => typeof role[k] === "boolean") || isScope(role.stockScope);
    const perms = Object.fromEntries(exports.STOCK_PERMS.map((k) => [k, false]));
    if (hasFlags) {
        for (const k of exports.STOCK_PERMS)
            perms[k] = role[k] === true;
        // Roles saved before "ເພີ່ມ/ແກ້ສິນຄ້າ" was split from "ຮັບເຂົ້າ" keep editing until re-saved.
        if (typeof role.stockEditProduct !== "boolean")
            perms.stockEditProduct = perms.stockRestock;
        return { perms, scope: isScope(role.stockScope) ? role.stockScope : "own", legacy: null };
    }
    const legacyName = String((_a = role.stockRole) !== null && _a !== void 0 ? _a : "");
    const legacy = LEGACY_STOCK_ROLES[legacyName];
    if (!legacy)
        return null;
    for (const k of legacy.perms)
        perms[k] = true;
    let scope = legacy.scope;
    if ((0, exports.isLPB)(who.branch) && legacyName === "Warehouse")
        scope = "all";
    if ((0, exports.isLPB)(who.branch) && legacyName === "Head" && who.department === HR_DEPT) {
        scope = "all";
        perms.stockReport = true;
    }
    return { perms, scope, legacy: legacyName };
}
const STOCK_OVERRIDE_KEYS = ["accessStock", ...exports.STOCK_PERMS];
const entryActive = (e, now) => {
    if (!e)
        return false;
    if (!e.expiresAt)
        return true;
    const t = new Date(e.expiresAt).getTime();
    return Number.isFinite(t) && t > now.getTime();
};
function applyStockOverride(role, ov, who, now = new Date()) {
    var _a;
    const grant = (k) => { var _a; return entryActive((_a = ov === null || ov === void 0 ? void 0 : ov.grants) === null || _a === void 0 ? void 0 : _a[k], now); };
    const deny = (k) => { var _a; return entryActive((_a = ov === null || ov === void 0 ? void 0 : ov.denies) === null || _a === void 0 ? void 0 : _a[k], now); };
    const touched = STOCK_OVERRIDE_KEYS.filter((k) => grant(k) || deny(k));
    const sc = ov === null || ov === void 0 ? void 0 : ov.stockScope;
    const scope = sc && entryActive(sc, now) && isScope(sc.value) ? sc.value : null;
    if (touched.length === 0 && !scope)
        return role;
    const out = Object.assign({}, role);
    const hasFlags = exports.STOCK_PERMS.some((k) => typeof role[k] === "boolean") || isScope(role.stockScope);
    if (!hasFlags) {
        // reuse resolveStockAccess so the LPB per-person widening of old roles is kept
        const legacy = resolveStockAccess(role, who);
        for (const k of exports.STOCK_PERMS)
            out[k] = !!(legacy === null || legacy === void 0 ? void 0 : legacy.perms[k]);
        out.stockScope = (_a = legacy === null || legacy === void 0 ? void 0 : legacy.scope) !== null && _a !== void 0 ? _a : "own";
        if (!legacy)
            out.accessStock = false;
    }
    else if (typeof role.stockEditProduct !== "boolean") {
        out.stockEditProduct = role.stockRestock === true;
    }
    delete out.stockRole;
    for (const k of touched) {
        if (deny(k))
            out[k] = false;
        else if (grant(k))
            out[k] = true;
    }
    if (scope)
        out.stockScope = scope;
    if (!isScope(out.stockScope))
        out.stockScope = "own";
    if (!deny("accessStock") && exports.STOCK_PERMS.some((k) => grant(k) && out[k] === true))
        out.accessStock = true;
    return out;
}
/** HRM override doc of `uid`; any read error -> null (= role only, the old behaviour). */
async function stockOverrideOf(uid) {
    try {
        const snap = await db().doc(`permissionOverrides/${uid}`).get();
        return snap.exists ? snap.data() : null;
    }
    catch (err) {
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
/**
 * Lao spelling variants found in HRM: "ນໍ້າ" (ໍ + ້ + າ) -> "ນ້ຳ" (້ + ຳ), "ໍາ" -> "ຳ".
 * Same as ssmi-portal-react/src/lib/hrm-names.ts.
 */
const normalizeLao = (s) => s.replace(/ໍ້າ/g, "້ຳ").replace(/ໍາ/g, "ຳ").replace(/\s+/g, " ").trim();
exports.normalizeLao = normalizeLao;
/** HRM work location ("ແຂວງຫຼວງພະບາງ", "ຫຼວງນໍ້າທາ") -> Stock branch ("ຫຼວງພະບາງ", "ຫຼວງນ້ຳທາ"). */
const stockBranchOf = (e) => {
    var _a, _b;
    const b = (0, exports.normalizeLao)(String((_b = (_a = e.workLocation) === null || _a === void 0 ? void 0 : _a.nameLo) !== null && _b !== void 0 ? _b : "")).replace(/^ແຂວງ/, "").trim();
    return b === "ນະຄອນຫຼວງພະບາງ" ? "ຫຼວງພະບາງ" : b;
};
exports.stockBranchOf = stockBranchOf;
const departmentOf = (e) => { var _a, _b; return (0, exports.normalizeLao)(String((_b = (_a = e.department) === null || _a === void 0 ? void 0 : _a.department) !== null && _b !== void 0 ? _b : "")); };
const isLPB = (b) => b.trim().toUpperCase() === "LPB" || b.includes("ຫຼວງພະບາງ");
exports.isLPB = isLPB;
const fullName = (e) => [e.firstNameLo, e.lastNameLo].filter(Boolean).join(" ");
async function stockUserOf(req) {
    var _a, _b, _c, _d, _e, _f;
    const uid = (_a = req.auth) === null || _a === void 0 ? void 0 : _a.uid;
    if (!uid)
        throw new https_1.HttpsError("unauthenticated", "ກະລຸນາເຂົ້າສູ່ລະບົບ");
    const emp = (await db().doc(`employees/${uid}`).get()).data();
    if (!(emp === null || emp === void 0 ? void 0 : emp.rolesUid) || emp.resignedAt)
        throw new https_1.HttpsError("permission-denied", "ບໍ່ພົບຂໍ້ມູນພະນັກງານໃນ HRM");
    const roleDoc = (_b = (await db().doc(`roles/${emp.rolesUid}`).get()).data()) !== null && _b !== void 0 ? _b : {};
    const department = departmentOf(emp);
    const branch = (0, exports.stockBranchOf)(emp);
    // role + HRM per-person override (ສິດພິເສດລາຍຄົນ)
    const role = applyStockOverride(((_c = roleDoc.role) !== null && _c !== void 0 ? _c : {}), await stockOverrideOf(uid), {
        branch,
        department,
    });
    const access = resolveStockAccess(role, { branch, department });
    if (!access)
        throw new https_1.HttpsError("permission-denied", "Role ໃນ HRM ບໍ່ມີສິດລະບົບສາງ (accessStock)");
    const email = String(emp.email || ((_d = req.auth) === null || _d === void 0 ? void 0 : _d.token.email) || "").toLowerCase();
    return {
        uid,
        email,
        name: fullName(emp) || email,
        role: (_e = access.legacy) !== null && _e !== void 0 ? _e : String((_f = roleDoc.name) !== null && _f !== void 0 ? _f : "-"),
        perms: access.perms,
        scope: access.scope,
        department,
        branch,
    };
}
/** Scope "all" may act for another branch (was: Admin / IT / LPB warehouse). */
const canPickBranch = (u) => u.scope === "all" || u.perms.stockApproveAll;
function targetBranch(u, requested) {
    const b = typeof requested === "string" ? requested.trim() : "";
    if (!b || b === "all" || b === u.branch)
        return u.branch;
    if (!canPickBranch(u))
        throw new https_1.HttpsError("permission-denied", "ທ່ານບໍ່ມີສິດເຮັດລາຍການຂອງສາຂານີ້");
    return b;
}
// ------------------------------------------------------------------ helpers
const productDocId = (branch, code) => `${branch}__${code}`.replace(/\//g, "_");
exports.productDocId = productDocId;
function vientiane(d = new Date()) {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
        timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit",
        hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    }).formatToParts(d).map((x) => [x.type, x.value]));
    const hour = p.hour === "24" ? "00" : p.hour;
    return {
        sheet: `${p.year}-${p.month}-${p.day} ${hour}:${p.minute}:${p.second}`,
        human: `${p.day}/${p.month}/${p.year} ${hour}:${p.minute}:${p.second}`,
        month: Number(p.month),
        year: Number(p.year),
    };
}
/**
 * Name / unit / category come from the product docs, not from the client, so a request can't
 * show approvers a different item than the one whose stock it moves. Throws if any is missing.
 */
async function itemsFromProducts(items, branch) {
    const snaps = await db().getAll(...items.map((i) => products().doc((0, exports.productDocId)(branch, i.id))));
    const missing = items.filter((_, n) => !snaps[n].exists).map((i) => i.name || i.id);
    if (missing.length)
        throw new https_1.HttpsError("failed-precondition", `ບໍ່ພົບສິນຄ້າໃນສາຂາ ${branch}: ${missing.join(", ")}`);
    return items.map((i, n) => {
        var _a, _b;
        const p = snaps[n].data();
        return Object.assign({ id: i.id, name: String((_a = p.name) !== null && _a !== void 0 ? _a : i.id).slice(0, 200), unit: String((_b = p.unit) !== null && _b !== void 0 ? _b : "").slice(0, 50), qty: i.qty }, (p.category ? { category: String(p.category).slice(0, 100) } : {}));
    });
}
/** Product photo: an https URL (Firebase Storage) or a bare Google Drive file id (old data). */
function cleanImage(v) {
    const s = str(v, 1000).trim();
    if (!s || /^https:\/\//i.test(s) || /^[A-Za-z0-9_-]{10,200}$/.test(s))
        return s;
    throw new https_1.HttpsError("invalid-argument", "ລິ້ງຮູບບໍ່ຖືກຕ້ອງ");
}
function cleanItems(raw) {
    if (!Array.isArray(raw) || raw.length === 0 || raw.length > 100) {
        throw new https_1.HttpsError("invalid-argument", "ລາຍການສິນຄ້າບໍ່ຖືກຕ້ອງ");
    }
    return raw.map((r) => {
        var _a, _b;
        const i = r;
        const qty = Number(i.qty);
        if (!i.id || !Number.isInteger(qty) || qty <= 0) {
            throw new https_1.HttpsError("invalid-argument", "ຈຳນວນສິນຄ້າຕ້ອງເປັນຈຳນວນເຕັມຫຼາຍກວ່າ 0");
        }
        return Object.assign({ id: String(i.id).slice(0, 100), name: String((_a = i.name) !== null && _a !== void 0 ? _a : "").slice(0, 200), unit: String((_b = i.unit) !== null && _b !== void 0 ? _b : "").slice(0, 50), qty }, (i.category ? { category: String(i.category).slice(0, 100) } : {}));
    });
}
async function newReqId(prefix) {
    for (let n = 0; n < 10; n++) {
        const id = `${prefix}-${Math.floor(100000 + Math.random() * 900000)}`;
        if (!(await requests().doc(id).get()).exists)
            return id;
    }
    throw new https_1.HttpsError("internal", "ສ້າງເລກທີ່ບໍ່ສຳເລັດ ກະລຸນາລອງໃໝ່");
}
const str = (v, max = 500) => String(v !== null && v !== void 0 ? v : "").slice(0, max);
async function writeLog(u, action, details, refId = "-", extra = {}) {
    var _a, _b, _c, _d, _e;
    try {
        await db().collection("stock_logs").add(Object.assign({ ts: Date.now(), at: admin.firestore.FieldValue.serverTimestamp(), user: (_a = u === null || u === void 0 ? void 0 : u.name) !== null && _a !== void 0 ? _a : "System", email: (_b = u === null || u === void 0 ? void 0 : u.email) !== null && _b !== void 0 ? _b : "", role: (_c = u === null || u === void 0 ? void 0 : u.role) !== null && _c !== void 0 ? _c : "-", department: (_d = u === null || u === void 0 ? void 0 : u.department) !== null && _d !== void 0 ? _d : "-", branch: (_e = u === null || u === void 0 ? void 0 : u.branch) !== null && _e !== void 0 ? _e : "-", action, details: str(details, 2000), refId }, extra));
    }
    catch (e) {
        console.error("[stock] log failed", e);
    }
}
// ------------------------------------------------------------------ email
/** Who gets the email for a stage. Legacy roles: Head -> head stage, Warehouse -> warehouse stage. */
const NOTIFY = {
    head: { perm: "stockApproveHead", legacy: "Head" },
    warehouse: { perm: "stockApproveWarehouse", legacy: "Warehouse" },
};
/** HRM employees who approve this stage in `branch` (optionally one department). */
async function recipients(stage, branch, department) {
    var _a, _b, _c, _d;
    const { perm, legacy } = NOTIFY[stage];
    const [byFlag, byLegacy] = await Promise.all([
        db().collection("roles").where(`role.${perm}`, "==", true).get(),
        db().collection("roles").where("role.stockRole", "==", legacy).get(),
    ]);
    const roleIds = new Set();
    for (const d of [...byFlag.docs, ...byLegacy.docs]) {
        // stage approval is the same for everyone in a role (the per-person legacy rules only widen the scope)
        const access = resolveStockAccess(((_a = d.data().role) !== null && _a !== void 0 ? _a : {}), { branch: "", department: "" });
        if (access === null || access === void 0 ? void 0 : access.perms[perm])
            roleIds.add(d.id);
    }
    const ids = [...roleIds];
    const out = new Set();
    for (let i = 0; i < ids.length; i += 30) {
        const snap = await db().collection("employees").where("rolesUid", "in", ids.slice(i, i + 30)).get();
        for (const d of snap.docs) {
            const e = d.data();
            if (e.resignedAt || !e.email || (0, exports.stockBranchOf)(e) !== branch)
                continue;
            if (department && departmentOf(e) !== department)
                continue;
            out.add(e.email.toLowerCase());
        }
    }
    // Per-person overrides can add or remove this stage for someone, whatever their role says.
    try {
        const ovSnap = await db().collection("permissionOverrides").get();
        for (const ovDoc of ovSnap.docs) {
            const ov = ovDoc.data();
            const e = (await db().doc(`employees/${ovDoc.id}`).get()).data();
            if (!(e === null || e === void 0 ? void 0 : e.email) || !e.rolesUid)
                continue;
            const who = { branch: (0, exports.stockBranchOf)(e), department: departmentOf(e) };
            const baseRole = ((_c = (_b = (await db().doc(`roles/${e.rolesUid}`).get()).data()) === null || _b === void 0 ? void 0 : _b.role) !== null && _c !== void 0 ? _c : {});
            const role = applyStockOverride(baseRole, ov, who);
            if (role === baseRole)
                continue; // no stock override -> role decided above
            const email = e.email.toLowerCase();
            const inScope = !e.resignedAt && who.branch === branch && (!department || who.department === department);
            if (inScope && ((_d = resolveStockAccess(role, who)) === null || _d === void 0 ? void 0 : _d.perms[perm]))
                out.add(email);
            else
                out.delete(email);
        }
    }
    catch (err) {
        console.warn("[stock] override recipients skipped:", err);
    }
    return [...out];
}
async function notify(stage, branch, department, title, lead, reqId, items, by) {
    const to = await recipients(stage, branch, department);
    const html = (0, layout_1.renderEmailShell)({
        title,
        lead,
        accent: layout_1.COLORS.brand,
        detailRows: (0, layout_1.detailRow)("ເລກທີ່", (0, layout_1.escapeHtml)(reqId)) +
            (0, layout_1.detailRow)("ສາຂາ", (0, layout_1.escapeHtml)(branch)) +
            (0, layout_1.detailRow)("ຜູ້ຂໍ", (0, layout_1.escapeHtml)(by)) +
            (0, layout_1.detailRow)("ລາຍການ", items.map((i) => `${(0, layout_1.escapeHtml)(i.name)} × ${i.qty}`).join("<br>")),
        ctaLabel: "ເປີດລະບົບສາງ",
        ctaUrl: stockPortalUrl(),
    });
    await (0, resend_1.sendResendEmail)({ to, subject: `[SSMI Stock - ${branch}] ${title}: ${reqId}`, html, tag: `stock-${stage}` });
}
// ------------------------------------------------------------------ callables
/** stockWithdraw: ask to withdraw items (stock is cut when the warehouse approves). */
exports.stockCreateRequest = (0, https_1.onCall)(CALLABLE, async (req) => {
    var _a, _b;
    const u = await stockUserOf(req);
    if (!u.perms.stockWithdraw)
        throw new https_1.HttpsError("permission-denied", "ທ່ານບໍ່ມີສິດເບີກສິນຄ້າ");
    const branch = targetBranch(u, (_a = req.data) === null || _a === void 0 ? void 0 : _a.targetBranch);
    const items = await itemsFromProducts(cleanItems((_b = req.data) === null || _b === void 0 ? void 0 : _b.items), branch);
    const reqId = await newReqId("REQ");
    const t = vientiane();
    await requests().doc(reqId).set({
        req_id: reqId,
        type: "withdraw",
        status: "Pending Head",
        branch,
        department: u.department,
        requester: u.name,
        requesterUid: u.uid,
        requesterEmail: u.email,
        items,
        head_comment: "",
        wh_comment: "",
        proofUrls: [],
        date: t.sheet,
        ts: Date.now(),
        month: t.month,
        year: t.year,
        createdAt: admin.firestore.FieldValue.serverTimestamp(),
    });
    await writeLog(u, "Create Request", `Requested: ${items.map((i) => `${i.name} (${i.qty})`).join(", ")}`, reqId);
    const dept = (0, exports.isLPB)(branch) ? (u.department === CLEANING_DEPT ? HR_DEPT : u.department) : null;
    await notify("head", branch, dept, "ຄຳຂໍເບີກໃໝ່", `${u.name} (${u.department}) ຂໍເບີກສິນຄ້າ ລໍຖ້າຫົວໜ້າອະນຸມັດ`, reqId, items, u.name);
    return { success: true, reqId };
});
/** stockRestock: ask to add stock (applied when a Head approves). `images`: JPEG data URLs. */
exports.stockRestock = (0, https_1.onCall)(Object.assign(Object.assign({}, CALLABLE), { memory: "512MiB" }), async (req) => {
    var _a, _b, _c;
    const u = await stockUserOf(req);
    if (!u.perms.stockRestock)
        throw new https_1.HttpsError("permission-denied", "ທ່ານບໍ່ມີສິດຮັບສິນຄ້າເຂົ້າສາງ");
    const branch = targetBranch(u, (_a = req.data) === null || _a === void 0 ? void 0 : _a.targetBranch);
    const items = await itemsFromProducts(cleanItems((_b = req.data) === null || _b === void 0 ? void 0 : _b.items), branch);
    const reqId = await newReqId("ADD");
    const images = Array.isArray((_c = req.data) === null || _c === void 0 ? void 0 : _c.images) ? req.data.images.slice(0, 10) : [];
    const proofUrls = [];
    let warning = "";
    for (const [n, img] of images.entries()) {
        const m = typeof img === "string" ? img.match(/^data:(image\/(?:jpeg|png|webp));base64,(.+)$/) : null;
        if (!m || m[2].length > 4000000) {
            warning = "ບາງຮູບບໍ່ສາມາດບັນທຶກໄດ້";
            continue;
        }
        try {
            const ext = m[1] === "image/jpeg" ? "jpg" : m[1].split("/")[1];
            const file = (0, storage_1.getStorage)().bucket().file(`stock-proofs/${reqId}/${(0, crypto_1.randomUUID)()}.${ext}`);
            await file.save(Buffer.from(m[2], "base64"), {
                contentType: m[1],
                resumable: false,
                metadata: { cacheControl: "public, max-age=31536000", metadata: { firebaseStorageDownloadTokens: (0, crypto_1.randomUUID)(), photo: String(n + 1) } },
            });
            proofUrls.push(await (0, storage_1.getDownloadURL)(file));
        }
        catch (e) {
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
    await notify("head", branch, (0, exports.isLPB)(branch) ? HR_DEPT : null, "ຄຳຂໍຮັບເຂົ້າສາງໃໝ່", `${u.name} (Warehouse) ຂໍຮັບສິນຄ້າເຂົ້າສາງ ລໍຖ້າຫົວໜ້າອະນຸມັດ`, reqId, items, u.name);
    return { success: true, reqId, warning };
});
/** Head / Warehouse decision. The stage is taken from the request's status, not from the client. */
exports.stockDecide = (0, https_1.onCall)(CALLABLE, async (req) => {
    var _a, _b, _c, _d;
    const u = await stockUserOf(req);
    const reqId = str((_a = req.data) === null || _a === void 0 ? void 0 : _a.reqId, 50);
    const decision = ((_b = req.data) === null || _b === void 0 ? void 0 : _b.decision) === "Approve" ? "Approve" : ((_c = req.data) === null || _c === void 0 ? void 0 : _c.decision) === "Reject" ? "Reject" : null;
    if (!reqId || !decision)
        throw new https_1.HttpsError("invalid-argument", "ຂໍ້ມູນບໍ່ຄົບ");
    const comment = str((_d = req.data) === null || _d === void 0 ? void 0 : _d.comment, 1000).trim();
    const t = vientiane();
    const finalComment = `[By ${u.name}] ${t.human}${comment ? " | " + comment : ""}`;
    const result = await db().runTransaction(async (tx) => {
        var _a, _b, _c;
        const ref = requests().doc(reqId);
        const snap = await tx.get(ref);
        if (!snap.exists)
            throw new https_1.HttpsError("not-found", "ບໍ່ພົບລາຍການ");
        const r = snap.data();
        const status = String(r.status);
        if (!PENDING.includes(status))
            throw new https_1.HttpsError("failed-precondition", "ລາຍການນີ້ໄດ້ຮັບການດຳເນີນການໄປແລ້ວ");
        const stage = status.startsWith("Pending Head") ? "head" : "warehouse";
        const restock = status.includes("Restock");
        const branch = String(r.branch);
        const reqDept = String((_a = r.department) !== null && _a !== void 0 ? _a : "").trim();
        const superUser = u.perms.stockApproveAll;
        let allowed = superUser;
        if (!allowed && stage === "head" && u.perms.stockApproveHead && branch === u.branch) {
            if (!(0, exports.isLPB)(u.branch))
                allowed = true;
            else if (u.department === HR_DEPT)
                allowed = reqDept === HR_DEPT || reqDept === CLEANING_DEPT || restock;
            else
                allowed = reqDept === u.department;
        }
        if (!allowed && stage === "warehouse" && u.perms.stockApproveWarehouse && branch === u.branch)
            allowed = true;
        if (!allowed) {
            return { denied: true };
        }
        if (stage === "warehouse" && decision === "Approve" && !superUser && (Number(r.month) !== t.month || Number(r.year) !== t.year)) {
            throw new https_1.HttpsError("failed-precondition", "ບໍ່ສາມາດອະນຸມັດບິນຂ້າມເດືອນໄດ້");
        }
        const items = ((_b = r.items) !== null && _b !== void 0 ? _b : []);
        const moves = (stage === "head" && restock) || stage === "warehouse" ? decision === "Approve" : false;
        const sign = stage === "head" ? 1 : -1; // head approves restock (+), warehouse dispatches (-)
        // All reads before writes (Firestore transaction rule).
        const prodRefs = moves ? items.map((i) => products().doc((0, exports.productDocId)(branch, i.id))) : [];
        const prodSnaps = prodRefs.length ? await tx.getAll(...prodRefs) : [];
        if (moves) {
            const failed = [];
            prodSnaps.forEach((p, n) => {
                if (!p.exists)
                    failed.push(`${items[n].name} (ບໍ່ພົບສິນຄ້າ)`);
                else if (sign < 0 && Number(p.data().stock) < items[n].qty)
                    failed.push(`${items[n].name} (ເຫຼືອ: ${p.data().stock})`);
            });
            if (failed.length)
                throw new https_1.HttpsError("failed-precondition", `ບໍ່ສາມາດອະນຸມັດໄດ້! ${failed.join(", ")}`);
            prodSnaps.forEach((p, n) => tx.update(p.ref, {
                stock: Number(p.data().stock) + sign * items[n].qty,
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            }));
        }
        const patch = { updatedAt: admin.firestore.FieldValue.serverTimestamp() };
        if (stage === "head") {
            patch.head_comment = finalComment;
            patch.status = decision === "Reject" ? "Rejected by Head" : restock ? "Restock" : "Pending Warehouse";
        }
        else {
            patch.wh_comment = finalComment;
            patch.status = decision === "Reject" ? "Rejected by Warehouse" : "Completed";
        }
        tx.update(ref, patch);
        return { denied: false, stage, restock, branch, items, requester: String((_c = r.requester) !== null && _c !== void 0 ? _c : "") };
    });
    if (result.denied) {
        await writeLog(u, "Unauthorized Action Attempt", `Tried to ${decision} request ${reqId}`, reqId);
        throw new https_1.HttpsError("permission-denied", "ທ່ານບໍ່ມີສິດອະນຸມັດລາຍການຂອງສາຂາ ຫຼື ພະແນກນີ້");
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
 * `cancelledFrom`. Who may cancel (same rules as cancelRight in ssmi-service permissions.ts):
 *  - still pending: the requester, a same-branch Head/Warehouse approver, or stockApproveAll.
 *    Nothing was moved yet, so stock is untouched.
 *  - "Completed" withdraw: same-branch stockApproveWarehouse (this month) or stockApproveAll.
 *    The items go back into stock (+qty).
 *  - "Restock" (approved): same-branch stockApproveHead (this month) or stockApproveAll.
 *    The added items are taken out again (-qty); refused if the stock is already lower.
 */
exports.stockCancel = (0, https_1.onCall)(CALLABLE, async (req) => {
    var _a, _b;
    const u = await stockUserOf(req);
    const reqId = str((_a = req.data) === null || _a === void 0 ? void 0 : _a.reqId, 50);
    if (!reqId)
        throw new https_1.HttpsError("invalid-argument", "ຂໍ້ມູນບໍ່ຄົບ");
    const comment = str((_b = req.data) === null || _b === void 0 ? void 0 : _b.comment, 1000).trim();
    const t = vientiane();
    const note = `[Cancelled by ${u.name}] ${t.human}${comment ? " | " + comment : ""}`;
    const result = await db().runTransaction(async (tx) => {
        var _a, _b;
        const ref = requests().doc(reqId);
        const snap = await tx.get(ref);
        if (!snap.exists)
            throw new https_1.HttpsError("not-found", "ບໍ່ພົບລາຍການ");
        const r = snap.data();
        const status = String(r.status);
        const branch = String(r.branch);
        const sameBranch = branch === u.branch;
        const all = u.perms.stockApproveAll;
        const thisMonth = Number(r.month) === t.month && Number(r.year) === t.year;
        let sign = 0; // stock change applied to each item
        let allowed = false;
        if (PENDING.includes(status)) {
            const mine = r.requesterUid ? r.requesterUid === u.uid : String((_a = r.requester) !== null && _a !== void 0 ? _a : "") === u.name;
            allowed = all || mine || (sameBranch && (u.perms.stockApproveHead || u.perms.stockApproveWarehouse));
        }
        else if (status === "Completed") {
            allowed = all || (sameBranch && u.perms.stockApproveWarehouse && thisMonth);
            sign = 1;
        }
        else if (status === "Restock") {
            allowed = all || (sameBranch && u.perms.stockApproveHead && thisMonth);
            sign = -1;
        }
        else {
            throw new https_1.HttpsError("failed-precondition", "ລາຍການນີ້ຍົກເລີກບໍ່ໄດ້");
        }
        if (!allowed)
            return { denied: true };
        const items = ((_b = r.items) !== null && _b !== void 0 ? _b : []);
        if (sign !== 0 && items.length) {
            // All reads before writes (Firestore transaction rule).
            const prodSnaps = await tx.getAll(...items.map((i) => products().doc((0, exports.productDocId)(branch, i.id))));
            const failed = [];
            prodSnaps.forEach((p, n) => {
                if (!p.exists)
                    failed.push(`${items[n].name} (ບໍ່ພົບສິນຄ້າ)`);
                else if (sign < 0 && Number(p.data().stock) < items[n].qty)
                    failed.push(`${items[n].name} (ເຫຼືອ: ${p.data().stock})`);
            });
            if (failed.length)
                throw new https_1.HttpsError("failed-precondition", `ບໍ່ສາມາດຍົກເລີກໄດ້! ${failed.join(", ")}`);
            prodSnaps.forEach((p, n) => tx.update(p.ref, {
                stock: Number(p.data().stock) + sign * items[n].qty,
                updatedAt: admin.firestore.FieldValue.serverTimestamp(),
            }));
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
        return { denied: false, status, sign, items };
    });
    if (result.denied) {
        await writeLog(u, "Unauthorized Action Attempt", `Tried to cancel request ${reqId}`, reqId);
        throw new https_1.HttpsError("permission-denied", "ທ່ານບໍ່ມີສິດຍົກເລີກລາຍການນີ້");
    }
    const moved = result.sign
        ? ` | Stock ${result.sign > 0 ? "returned" : "removed"}: ${result.items.map((i) => `${i.name} (${result.sign > 0 ? "+" : "-"}${i.qty})`).join(", ")}`
        : "";
    await writeLog(u, "Cancel Request", `Cancelled (was ${result.status}), Comment: ${comment || "-"}${moved}`, reqId);
    return { success: true };
});
/** stockEditProduct: create or edit a product (no quantity). stockEditQty: may also set stock. */
exports.stockSaveProduct = (0, https_1.onCall)(CALLABLE, async (req) => {
    var _a;
    const u = await stockUserOf(req);
    if (!u.perms.stockEditProduct && !u.perms.stockEditQty)
        throw new https_1.HttpsError("permission-denied", "ທ່ານບໍ່ມີສິດແກ້ໄຂສິນຄ້າ");
    const d = ((_a = req.data) !== null && _a !== void 0 ? _a : {});
    const code = str(d.id, 100).trim();
    const name = str(d.name, 200).trim();
    if (!code || !name)
        throw new https_1.HttpsError("invalid-argument", "ກະລຸນາໃສ່ລະຫັດ ແລະ ຊື່ສິນຄ້າ");
    const branch = targetBranch(u, d.branch);
    const ref = products().doc((0, exports.productDocId)(branch, code));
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
            tx.set(ref, Object.assign(Object.assign({}, base), { stock: setStock !== null && setStock !== void 0 ? setStock : 0 }));
            return true;
        }
        tx.update(ref, Object.assign(Object.assign({}, base), (setStock !== null ? { stock: setStock } : {})));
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
function stockReadProfile(u) {
    const seeAll = u.scope === "all" || u.perms.stockApproveAll;
    const lpb = (0, exports.isLPB)(u.branch);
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
/**
 * Called by the portal when Stock opens: refreshes `stock_users/{uid}` from the live HRM role,
 * then returns it. Firestore rules read this doc to allow only in-scope stock reads.
 */
exports.stockSyncProfile = (0, https_1.onCall)(CALLABLE, async (req) => {
    const u = await stockUserOf(req);
    const profile = stockReadProfile(u);
    await db().doc(`stock_users/${u.uid}`).set(Object.assign(Object.assign({}, profile), { syncedAt: Date.now() }));
    return { success: true, profile };
});
/**
 * UI-only events the portal may log itself. Everything that changes data (create, decide,
 * save product…) is logged by its own function above, so a client can't write a fake
 * "Head Action" / "Create Product" entry into the audit trail.
 */
const UI_LOG_ACTIONS = new Set(["Navigate", "View Request Details", "Print Report"]);
/** Fire-and-forget audit entries from the UI (navigation, report prints...). */
exports.stockLogAction = (0, https_1.onCall)(CALLABLE, async (req) => {
    var _a, _b, _c;
    const u = await stockUserOf(req);
    const action = str((_a = req.data) === null || _a === void 0 ? void 0 : _a.action, 100);
    if (!UI_LOG_ACTIONS.has(action))
        throw new https_1.HttpsError("invalid-argument", "Unknown log action");
    await writeLog(u, action, str((_b = req.data) === null || _b === void 0 ? void 0 : _b.details, 300), str((_c = req.data) === null || _c === void 0 ? void 0 : _c.refId, 50) || "-", { source: "ui" });
    return { success: true };
});
exports.stockSubmitFeedback = (0, https_1.onCall)(CALLABLE, async (req) => {
    var _a, _b, _c;
    const u = await stockUserOf(req);
    await db().collection("stock_feedback").add({
        ts: Date.now(),
        user: u.name,
        email: u.email,
        role: u.role,
        department: u.department,
        branch: u.branch,
        context: str((_a = req.data) === null || _a === void 0 ? void 0 : _a.context, 200),
        rating: Math.max(0, Math.min(5, Number((_b = req.data) === null || _b === void 0 ? void 0 : _b.rating) || 0)),
        comment: str((_c = req.data) === null || _c === void 0 ? void 0 : _c.comment, 2000),
    });
    return { success: true };
});
/** 1st of each month: pending requests from earlier months are rejected (was done on every load in Apps Script). */
exports.stockAutoRejectCrossMonth = (0, scheduler_1.onSchedule)({ schedule: "5 0 1 * *", timeZone: TZ, region: REGION }, async () => {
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
    if (old.length)
        await writeLog(null, "Auto Reject", `Rejected ${old.length} cross-month pending request(s)`);
});
//# sourceMappingURL=stock.js.map