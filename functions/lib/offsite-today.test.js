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
//# sourceMappingURL=offsite-today.test.js.map