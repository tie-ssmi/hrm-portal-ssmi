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

// Thu 2026-12-17 .. Tue 2026-12-22 with Sat/Sun ticked "ບໍ່ໄລ່ອັດຕາກິນ"
const withDayPlan = {
  ...request,
  startDate: "2026-12-17",
  endDate: "2026-12-22",
  workDates: ["2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"],
};

test("workDates: check-in allowed on a listed work day", () => {
  assert.equal(pickTodayOffsiteRequest([withDayPlan], "U1", "2026-12-21"), withDayPlan);
});

test("workDates: a rest day left out of workDates refuses check-in", () => {
  for (const day of ["2026-12-19", "2026-12-20"]) {
    assert.equal(pickTodayOffsiteRequest([withDayPlan], "U1", day), null);
  }
});

test("workDates: a worked Sunday allows check-in", () => {
  const sundayWorked = {
    ...request,
    startDate: "2026-12-20",
    endDate: "2026-12-25",
    workDates: ["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"],
  };
  assert.equal(pickTodayOffsiteRequest([sundayWorked], "U1", "2026-12-20"), sundayWorked);
});

test("workDates outside the date range never allow check-in", () => {
  const stray = { ...withDayPlan, workDates: ["2026-12-30"] };
  assert.equal(pickTodayOffsiteRequest([stray], "U1", "2026-12-30"), null);
});

test("docs without workDates still cover every day of the range", () => {
  assert.equal(pickTodayOffsiteRequest([request], "U1", "2026-11-25"), request);
});
