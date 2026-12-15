"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const strict_1 = __importDefault(require("node:assert/strict"));
const offsite_today_1 = require("./offsite-today");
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
(0, node_test_1.test)("accepts an approved request despite unused null approval slots", () => {
    strict_1.default.equal((0, offsite_today_1.pickTodayOffsiteRequest)([request], "U1", "2026-11-27"), request);
});
(0, node_test_1.test)("only requests with approved status qualify", () => {
    for (const status of ["pending", "rejected", "cancelled"]) {
        strict_1.default.equal((0, offsite_today_1.pickTodayOffsiteRequest)([Object.assign(Object.assign({}, request), { status })], "U1", "2026-11-27"), null);
    }
});
// Thu 2026-12-17 .. Tue 2026-12-22 with Sat/Sun ticked "ບໍ່ໄລ່ອັດຕາກິນ"
const withDayPlan = Object.assign(Object.assign({}, request), { startDate: "2026-12-17", endDate: "2026-12-22", workDates: ["2026-12-17", "2026-12-18", "2026-12-21", "2026-12-22"] });
(0, node_test_1.test)("workDates: check-in allowed on a listed work day", () => {
    strict_1.default.equal((0, offsite_today_1.pickTodayOffsiteRequest)([withDayPlan], "U1", "2026-12-21"), withDayPlan);
});
(0, node_test_1.test)("workDates: a rest day left out of workDates refuses check-in", () => {
    for (const day of ["2026-12-19", "2026-12-20"]) {
        strict_1.default.equal((0, offsite_today_1.pickTodayOffsiteRequest)([withDayPlan], "U1", day), null);
    }
});
(0, node_test_1.test)("workDates: a worked Sunday allows check-in", () => {
    const sundayWorked = Object.assign(Object.assign({}, request), { startDate: "2026-12-20", endDate: "2026-12-25", workDates: ["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25"] });
    strict_1.default.equal((0, offsite_today_1.pickTodayOffsiteRequest)([sundayWorked], "U1", "2026-12-20"), sundayWorked);
});
(0, node_test_1.test)("workDates outside the date range never allow check-in", () => {
    const stray = Object.assign(Object.assign({}, withDayPlan), { workDates: ["2026-12-30"] });
    strict_1.default.equal((0, offsite_today_1.pickTodayOffsiteRequest)([stray], "U1", "2026-12-30"), null);
});
(0, node_test_1.test)("docs without workDates still cover every day of the range", () => {
    strict_1.default.equal((0, offsite_today_1.pickTodayOffsiteRequest)([request], "U1", "2026-11-25"), request);
});
//# sourceMappingURL=offsite-today.test.js.map