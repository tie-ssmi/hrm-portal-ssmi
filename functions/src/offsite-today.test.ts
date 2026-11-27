import { test } from "node:test";
import assert from "node:assert/strict";

import { pickTodayOffsiteRequest } from "./offsite-today";

const request = {
  formType: "workOutside",
  status: "approved",
  startDate: "2026-11-23",
  endDate: "2026-11-27",
  teammate: [{ uid: "U1" }],
  approvals: [
    { decision: "approved" },
    { decision: "approved" },
    null,
  ],
};

test("accepts an approved request despite unused null approval slots", () => {
  assert.equal(
    pickTodayOffsiteRequest([request], "U1", "2026-11-27"),
    request,
  );
});

test("only requests with approved status qualify", () => {
  for (const status of ["pending", "rejected", "cancelled"]) {
    assert.equal(
      pickTodayOffsiteRequest([{ ...request, status }], "U1", "2026-11-27"),
      null,
    );
  }
});
