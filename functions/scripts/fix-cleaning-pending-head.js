// ແກ້ຄຳຂໍເບີກເກົ່າຂອງ ແມ່ບ້ານ ສາຂາຫຼວງພະບາງ ທີ່ຍັງຄ້າງ "Pending Head" → "Pending Warehouse"
//
// ຕັ້ງແຕ່ 2026-12-04 stockCreateRequest (functions/src/stock.ts) ໃຫ້ແມ່ບ້ານ LPB ຂ້າມຂັ້ນຫົວໜ້າ
// (ອະນຸມັດອັດຕະໂນມັດ). Script ນີ້ເຮັດແບບດຽວກັນກັບຄຳຂໍທີ່ສ້າງກ່ອນໜ້ານັ້ນ.
//   - ບໍ່ແຕະສະຕ໊ອກ (ສະຕ໊ອກຖືກຕັດຕອນສາງອະນຸມັດ)
//   - ບໍ່ສົ່ງ email — ບອກສາງ LPB ເອງ
//   - ແຕ່ລະອັນແກ້ໃນ transaction: ຖ້າສະຖານະປ່ຽນໄປແລ້ວ (ຫົວໜ້າອະນຸມັດ/ຍົກເລີກ) → ຂ້າມ
//   - ຂຽນ stock_logs "Head Action" ທຸກອັນທີ່ແກ້
//
// ວິທີໃຊ້ (ຈາກ folder functions/; ໃຊ້ gcloud application-default credentials ຫຼື GOOGLE_APPLICATION_CREDENTIALS):
//   node scripts/fix-cleaning-pending-head.js            ← dry-run, ບໍ່ປ່ຽນຫຍັງ
//   node scripts/fix-cleaning-pending-head.js --apply    ← ແກ້ແທ້

const admin = require("firebase-admin");

const APPLY = process.argv.includes("--apply");
admin.initializeApp({ projectId: process.env.GCLOUD_PROJECT || "hrm-ssmi" });
const db = admin.firestore();

const CLEANING_DEPT = "ແມ່ບ້ານ";
const normalizeLao = (s) => String(s ?? "").replace(/ໍ້າ/g, "້ຳ").replace(/ໍາ/g, "ຳ").replace(/\s+/g, " ").trim();
const isLPB = (b) => b.trim().toUpperCase() === "LPB" || b.includes("ຫຼວງພະບາງ");
const matches = (r) =>
  r.status === "Pending Head" &&
  r.type === "withdraw" &&
  isLPB(String(r.branch ?? "")) &&
  normalizeLao(r.department) === CLEANING_DEPT;

// ເວລາ Vientiane ແບບດຽວກັບ vientiane().human ໃນ stock.ts: D/M/YYYY HH:mm:ss
function vientianeHuman() {
  const p = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Vientiane", year: "numeric", month: "numeric", day: "numeric",
      hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false,
    }).formatToParts(new Date()).map((x) => [x.type, x.value]),
  );
  return `${p.day}/${p.month}/${p.year} ${p.hour === "24" ? "00" : p.hour}:${p.minute}:${p.second}`;
}

(async () => {
  const snap = await db.collection("stock_requests").where("status", "==", "Pending Head").get();
  const targets = snap.docs.filter((d) => matches(d.data()));
  console.log(`${APPLY ? "APPLY" : "DRY-RUN"} — Pending Head ທັງໝົດ ${snap.size}, ແມ່ບ້ານ LPB ${targets.length}\n`);
  for (const d of targets) {
    const r = d.data();
    const items = (r.items || []).map((i) => `${i.name} (${i.qty})`).join(", ");
    console.log(`  ${r.req_id}  ${r.date}  ${r.requester}  ${items}`);
  }
  if (!APPLY) {
    console.log("\nບໍ່ໄດ້ປ່ຽນຫຍັງ. ລັນດ້ວຍ --apply ເພື່ອແກ້ແທ້.");
    process.exit(0);
  }

  const note = `[Auto] ${vientianeHuman()} | ແມ່ບ້ານ ຫຼວງພະບາງ: ອະນຸມັດຂັ້ນຫົວໜ້າອັດຕະໂນມັດ (ແກ້ຄຳຂໍເກົ່າ)`;
  let done = 0;
  for (const d of targets) {
    const ok = await db.runTransaction(async (tx) => {
      const cur = await tx.get(d.ref);
      if (!cur.exists || !matches(cur.data())) return false;
      tx.update(d.ref, {
        status: "Pending Warehouse",
        head_comment: note,
        updatedAt: admin.firestore.FieldValue.serverTimestamp(),
      });
      return true;
    });
    const id = d.data().req_id || d.id;
    if (!ok) {
      console.log(`  ຂ້າມ ${id} — ສະຖານະປ່ຽນໄປແລ້ວ`);
      continue;
    }
    await db.collection("stock_logs").add({
      ts: Date.now(),
      at: admin.firestore.FieldValue.serverTimestamp(),
      user: "System",
      email: "",
      role: "-",
      department: "-",
      branch: "-",
      action: "Head Action",
      details: "Decision: Approve (Auto, script fix-cleaning-pending-head — ແມ່ບ້ານ ຫຼວງພະບາງ)",
      refId: id,
    });
    console.log(`  ✓ ${id} → Pending Warehouse`);
    done++;
  }
  console.log(`\nແກ້ແລ້ວ ${done}/${targets.length}. ບອກສາງ LPB ໃຫ້ຈ່າຍຄຳຂໍເຫຼົ່ານີ້.`);
  process.exit(0);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
