import { test } from "node:test";
import assert from "node:assert/strict";
import { HttpsError } from "firebase-functions/v2/https";
import { assertCallerOwnsAttendance, assertEmployeeCanAttend } from "./attendance-auth";

const isHttpsError = (code: string) => (error: unknown) =>
  error instanceof HttpsError && error.code === code;

test("recordCheckIn: userUuid ກົງກັບ auth uid → ຜ່ານ ແລະ ຄືນ userUuid", () => {
  assert.equal(assertCallerOwnsAttendance("I269", "I269", "check in"), "I269");
});

test("recordCheckIn: userUuid ≠ auth uid → permission-denied", () => {
  // ກໍລະນີຈິງ: ບັນຊີ Auth "p6Z9..." ສົ່ງ userUuid = doc id ພະນັກງານ "I269..."
  assert.throws(
    () => assertCallerOwnsAttendance("p6Z9", "I269", "check in"),
    isHttpsError("permission-denied"),
  );
});

test("recordCheckOut: userUuid ≠ auth uid → permission-denied", () => {
  assert.throws(
    () => assertCallerOwnsAttendance("p6Z9", "I269", "check out"),
    isHttpsError("permission-denied"),
  );
});

test("userUuid ຫວ່າງ ຫຼື ບໍ່ແມ່ນ string → invalid-argument", () => {
  for (const bad of [undefined, "", 123]) {
    assert.throws(
      () => assertCallerOwnsAttendance("I269", bad, "check in"),
      isHttpsError("invalid-argument"),
    );
  }
});

test("assertEmployeeCanAttend: active/suspended → ຜ່ານ", () => {
  assert.doesNotThrow(() => assertEmployeeCanAttend({ status: "active" }));
  assert.doesNotThrow(() => assertEmployeeCanAttend({ status: "suspended" }));
  assert.doesNotThrow(() => assertEmployeeCanAttend({}));
});

test("assertEmployeeCanAttend: ລາອອກ/ພົ້ນສະພາບ/isActive=false/ບໍ່ມີ doc → permission-denied", () => {
  for (const emp of [
    { status: "resigned" },
    { status: "Resigned" },
    { status: "terminated" },
    { status: "retired" },
    { status: "delete" },
    { status: "active", isActive: false },
    undefined,
  ]) {
    assert.throws(() => assertEmployeeCanAttend(emp), isHttpsError("permission-denied"));
  }
});
