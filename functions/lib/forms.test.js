"use strict";
var __importDefault = (this && this.__importDefault) || function (mod) {
    return (mod && mod.__esModule) ? mod : { "default": mod };
};
Object.defineProperty(exports, "__esModule", { value: true });
const node_test_1 = require("node:test");
const strict_1 = __importDefault(require("node:assert/strict"));
const https_1 = require("firebase-functions/v2/https");
const forms_1 = require("./forms");
const isHttpsError = (code) => (error) => error instanceof https_1.HttpsError && error.code === code;
const emp = {
    uid: "U1",
    workLocationUuid: "B1",
    departmentUuid: "D1",
    employmentStatus: "permanent",
};
(0, node_test_1.test)("employeeAudienceKeys: all + emp + 8 ຄູ່ wildcard", () => {
    const keys = (0, forms_1.employeeAudienceKeys)(emp);
    strict_1.default.equal(keys.length, 10);
    strict_1.default.ok(keys.includes("all"));
    strict_1.default.ok(keys.includes("emp:U1"));
    strict_1.default.ok(keys.includes("g:B1:D1:permanent"));
    strict_1.default.ok(keys.includes("g:*:*:*"));
    strict_1.default.ok(keys.includes("g:B1:*:permanent"));
});
(0, node_test_1.test)("employeeAudienceKeys: ບໍ່ມີ employmentStatus → ບໍ່ກົງກັບຟອມທີ່ກອງສະຖານະ", () => {
    const keys = (0, forms_1.employeeAudienceKeys)({ uid: "U2", workLocationUuid: "B1", departmentUuid: "D1" });
    strict_1.default.equal(keys.length, 6);
    strict_1.default.ok(!keys.some((k) => k.endsWith(":permanent")));
});
(0, node_test_1.test)("isInAudience: ສາຂາ ∩ ພະແນກ ∩ ສະຖານະ", () => {
    strict_1.default.equal((0, forms_1.isInAudience)(["g:B1:D1:permanent"], emp), true);
    strict_1.default.equal((0, forms_1.isInAudience)(["g:B1:*:*"], emp), true);
    strict_1.default.equal((0, forms_1.isInAudience)(["g:*:*:permanent"], emp), true);
    // ສາຂາກົງ ແຕ່ພະແນກບໍ່ກົງ
    strict_1.default.equal((0, forms_1.isInAudience)(["g:B1:D2:*"], emp), false);
    // ສະເພາະຝຶກງານ
    strict_1.default.equal((0, forms_1.isInAudience)(["g:*:*:intern"], emp), false);
});
(0, node_test_1.test)("isInAudience: ຕັດຄົນອອກ ຊະນະທຸກ key", () => {
    strict_1.default.equal((0, forms_1.isInAudience)(["all"], emp, ["U1"]), false);
    strict_1.default.equal((0, forms_1.isInAudience)(["g:B1:D1:*", "emp:U1"], emp, ["U1"]), false);
    strict_1.default.equal((0, forms_1.isInAudience)(["all"], emp, ["U2"]), true);
    strict_1.default.equal((0, forms_1.isInAudience)(["all"], emp, "U1"), true);
});
(0, node_test_1.test)("isInAudience: ທົ່ວລະບົບ / ລາຍບຸກຄົນ / ຂໍ້ມູນເສຍ", () => {
    strict_1.default.equal((0, forms_1.isInAudience)(["all"], emp), true);
    strict_1.default.equal((0, forms_1.isInAudience)(["emp:U1"], emp), true);
    strict_1.default.equal((0, forms_1.isInAudience)(["emp:U9"], emp), false);
    strict_1.default.equal((0, forms_1.isInAudience)(undefined, emp), false);
    strict_1.default.equal((0, forms_1.isInAudience)([], emp), false);
});
const sections = [
    {
        id: "s1",
        title: "",
        questions: [
            { id: "name", type: "shortText", title: "ຊື່", required: true },
            { id: "note", type: "longText", title: "ໝາຍເຫດ", required: false },
            {
                id: "color",
                type: "radio",
                title: "ສີ",
                required: true,
                options: [
                    { id: "r", label: "ແດງ" },
                    { id: "g", label: "ຂຽວ" },
                ],
            },
            {
                id: "food",
                type: "checkbox",
                title: "ອາຫານ",
                required: false,
                options: [
                    { id: "a", label: "A" },
                    { id: "b", label: "B" },
                ],
            },
            { id: "score", type: "rating", title: "ຄະແນນ", required: false, ratingMax: 5 },
        ],
    },
];
(0, node_test_1.test)("validateAnswers: ຄຳຕອບຖືກ → trim, ຕັດ id ແປກປອມ ແລະ ຄ່າຫວ່າງອອກ", () => {
    const result = (0, forms_1.validateAnswers)(sections, {
        name: "  ມົວ  ",
        note: "",
        color: "g",
        food: ["a", "a", "b"],
        score: 4,
        hacked: "x",
    });
    strict_1.default.deepEqual(result, { name: "ມົວ", color: "g", food: ["a", "b"], score: 4 });
});
(0, node_test_1.test)("validateAnswers: ຂາດຄຳຖາມບັງຄັບ → invalid-argument", () => {
    strict_1.default.throws(() => (0, forms_1.validateAnswers)(sections, { name: "   ", color: "r" }), isHttpsError("invalid-argument"));
    strict_1.default.throws(() => (0, forms_1.validateAnswers)(sections, { name: "x" }), isHttpsError("invalid-argument"));
});
(0, node_test_1.test)("validateAnswers: ຕົວເລືອກ / ຄະແນນ / ຮູບແບບ ບໍ່ຖືກຕ້ອງ → invalid-argument", () => {
    const base = { name: "x", color: "r" };
    for (const bad of [
        Object.assign(Object.assign({}, base), { color: "zzz" }),
        Object.assign(Object.assign({}, base), { food: ["a", "zzz"] }),
        Object.assign(Object.assign({}, base), { food: "a" }),
        Object.assign(Object.assign({}, base), { score: 6 }),
        Object.assign(Object.assign({}, base), { score: 2.5 }),
        Object.assign(Object.assign({}, base), { name: 123 }),
        Object.assign(Object.assign({}, base), { name: "x".repeat(501) }),
    ]) {
        strict_1.default.throws(() => (0, forms_1.validateAnswers)(sections, bad), isHttpsError("invalid-argument"));
    }
    strict_1.default.throws(() => (0, forms_1.validateAnswers)(sections, null), isHttpsError("invalid-argument"));
    strict_1.default.throws(() => (0, forms_1.validateAnswers)(sections, ["x"]), isHttpsError("invalid-argument"));
});
const answerKey = {
    color: { correct: ["g"], points: 2 },
    food: { correct: ["a", "b"], points: 3 },
    // ຂໍ້ຄວາມ ບໍ່ຖືກກວດ ເຖິງມີ key
    name: { correct: ["x"], points: 5 },
};
(0, node_test_1.test)("gradeAnswers: ຖືກໝົດ → ຄະແນນເຕັມ, ຂໍ້ຄວາມບໍ່ນັບ", () => {
    const score = (0, forms_1.gradeAnswers)(sections, { name: "x", color: "g", food: ["b", "a"] }, answerKey);
    strict_1.default.equal(score.earned, 5);
    strict_1.default.equal(score.total, 5);
    strict_1.default.deepEqual(Object.keys(score.results).sort(), ["color", "food"]);
});
(0, node_test_1.test)("gradeAnswers: checkbox ຕ້ອງກົງທັງຊຸດ — ຂາດ ຫຼື ເກີນ = 0", () => {
    strict_1.default.equal((0, forms_1.gradeAnswers)(sections, { color: "g", food: ["a"] }, answerKey).earned, 2);
    strict_1.default.equal((0, forms_1.gradeAnswers)(sections, { color: "r", food: ["a", "b"] }, answerKey).earned, 3);
    const missed = (0, forms_1.gradeAnswers)(sections, {}, answerKey);
    strict_1.default.equal(missed.earned, 0);
    strict_1.default.equal(missed.total, 5);
    strict_1.default.equal(missed.results.color.correct, false);
});
(0, node_test_1.test)("gradeAnswers: ບໍ່ມີເສີຍ / ຄະແນນຕິດລົບ → ບໍ່ໃຫ້ຄະແນນ", () => {
    const score = (0, forms_1.gradeAnswers)(sections, { color: "g" }, {
        color: { correct: [], points: 2 },
        food: { correct: ["a"], points: -4 },
    });
    strict_1.default.equal(score.earned, 0);
    strict_1.default.equal(score.total, 2);
});
(0, node_test_1.test)("toShowResult: ຄ່າແປກ → none", () => {
    strict_1.default.equal((0, forms_1.toShowResult)("score"), "score");
    strict_1.default.equal((0, forms_1.toShowResult)("scoreAndAnswers"), "scoreAndAnswers");
    strict_1.default.equal((0, forms_1.toShowResult)("all"), "none");
    strict_1.default.equal((0, forms_1.toShowResult)(undefined), "none");
});
(0, node_test_1.test)("seededShuffle: seed ດຽວກັນ → ລຳດັບດຽວກັນ, ບໍ່ຕົກຫຼົ່ນ", () => {
    const items = Array.from({ length: 20 }, (_, i) => i);
    const a = (0, forms_1.seededShuffle)(items, "F1:U1");
    strict_1.default.deepEqual(a, (0, forms_1.seededShuffle)(items, "F1:U1"));
    strict_1.default.deepEqual([...a].sort((x, y) => x - y), items);
    strict_1.default.notDeepEqual(a, (0, forms_1.seededShuffle)(items, "F1:U2"));
    strict_1.default.notDeepEqual(a, items);
});
(0, node_test_1.test)("shuffleSectionsFor: ສຸ່ມຄຳຖາມ / ຕົວເລືອກ ຕາມຕັ້ງຄ່າ, ບໍ່ສຸ່ມ = ຄືເກົ່າ", () => {
    const many = [
        {
            id: "s",
            title: "",
            questions: Array.from({ length: 10 }, (_, i) => ({
                id: `q${i}`,
                type: "radio",
                title: `Q${i}`,
                required: false,
                options: Array.from({ length: 6 }, (_, j) => ({ id: `o${j}`, label: `O${j}` })),
            })),
        },
    ];
    strict_1.default.equal((0, forms_1.shuffleSectionsFor)(many, "x", { questions: false, choices: false }), many);
    const onlyChoices = (0, forms_1.shuffleSectionsFor)(many, "x", { questions: false, choices: true });
    strict_1.default.deepEqual(onlyChoices[0].questions.map((q) => q.id), many[0].questions.map((q) => q.id));
    strict_1.default.ok(onlyChoices[0].questions.some((q, i) => q.options[0].id !== many[0].questions[i].options[0].id));
    const both = (0, forms_1.shuffleSectionsFor)(many, "x", { questions: true, choices: true });
    strict_1.default.notDeepEqual(both[0].questions.map((q) => q.id), many[0].questions.map((q) => q.id));
    strict_1.default.equal(both[0].questions.length, 10);
});
const pool = (bankId, count, prefix) => Array.from({ length: count }, (_, i) => (Object.assign({ id: `${prefix}${i}`, type: "radio", title: `${prefix}${i}`, required: true, options: [{ id: "a", label: "A" }] }, (bankId ? { source: { bankId, questionId: `${prefix}${i}` } } : {}))));
const drawSections = [
    { id: "s", title: "", questions: [...pool("B1", 20, "x"), ...pool("B2", 10, "y"), ...pool(null, 3, "own")] },
];
(0, node_test_1.test)("toDrawSettings: ຕັດຄ່າ 0/ຕິດລົບ/ແປກ, ບໍ່ມີກຸ່ມ = ປິດ", () => {
    strict_1.default.deepEqual((0, forms_1.toDrawSettings)({ enabled: true, perGroup: { B1: 5, B2: 0, B3: -1, B4: "2" } }), {
        enabled: true,
        perGroup: { B1: 5, B4: 2 },
    });
    strict_1.default.equal((0, forms_1.toDrawSettings)({ enabled: true, perGroup: {} }).enabled, false);
    strict_1.default.equal((0, forms_1.toDrawSettings)(undefined).enabled, false);
});
(0, node_test_1.test)("drawSize: ບໍ່ເກີນຂະໜາດກຸ່ມ", () => {
    strict_1.default.equal((0, forms_1.drawSize)(drawSections, (0, forms_1.toDrawSettings)({ enabled: true, perGroup: { B1: 5, B2: 50, _form: 1 } })), 16);
});
(0, node_test_1.test)("drawQuestionIds: ຈຳນວນຕາມກຸ່ມ ແລະ seed ດຽວກັນ → ຊຸດດຽວກັນ", () => {
    const draw = (0, forms_1.toDrawSettings)({ enabled: true, perGroup: { B1: 5, B2: 2 } });
    const ids = (0, forms_1.drawQuestionIds)(drawSections, draw, {}, "F:U1");
    strict_1.default.equal(ids.filter((id) => id.startsWith("x")).length, 5);
    strict_1.default.equal(ids.filter((id) => id.startsWith("y")).length, 2);
    strict_1.default.deepEqual(ids, (0, forms_1.drawQuestionIds)(drawSections, draw, {}, "F:U1"));
});
(0, node_test_1.test)("drawQuestionIds: ຂໍ້ທີ່ໃຊ້ໜ້ອຍສຸດກ່ອນ → 4 ຄົນທຳອິດ (20/5) ບໍ່ຊ້ຳກັນເລີຍ, ແລ້ວວົນສະເໝີ", () => {
    var _a;
    const draw = (0, forms_1.toDrawSettings)({ enabled: true, perGroup: { B1: 5 } });
    const usage = {};
    const seen = new Set();
    for (let person = 0; person < 4; person++) {
        const ids = (0, forms_1.drawQuestionIds)(drawSections, draw, usage, `F:U${person}`);
        for (const id of ids) {
            strict_1.default.ok(!seen.has(id), `${id} ຊ້ຳ`);
            seen.add(id);
            usage[id] = ((_a = usage[id]) !== null && _a !== void 0 ? _a : 0) + 1;
        }
    }
    strict_1.default.equal(seen.size, 20);
    // ຄົນທີ 5–8 ກໍຄືກັນ: ທຸກຂໍ້ຖືກໃຊ້ 2 ເທື່ອພໍດີ
    for (let person = 4; person < 8; person++) {
        for (const id of (0, forms_1.drawQuestionIds)(drawSections, draw, usage, `F:U${person}`))
            usage[id] += 1;
    }
    strict_1.default.ok(Object.values(usage).every((n) => n === 2));
});
(0, node_test_1.test)("filterSections: ເກັບສະເພາະຂໍ້ທີ່ໄດ້ຮັບ ຕາມລຳດັບຟອມ", () => {
    const filtered = (0, forms_1.filterSections)(drawSections, ["y1", "x3", "own0"]);
    strict_1.default.deepEqual(filtered[0].questions.map((q) => q.id), ["x3", "y1", "own0"]);
});
(0, node_test_1.test)("effectiveFormStatus: ຕັ້ງເວລາເປີດ/ປິດ", () => {
    const at = (iso) => new Date(iso);
    const schedule = { openAt: "2026-11-01T01:00:00.000Z", closeAt: "2026-11-05T10:00:00.000Z" };
    strict_1.default.equal((0, forms_1.effectiveFormStatus)("scheduled", schedule, at("2026-11-01T00:59:59.000Z")), "scheduled");
    strict_1.default.equal((0, forms_1.effectiveFormStatus)("scheduled", schedule, at("2026-11-01T01:00:00.000Z")), "open");
    strict_1.default.equal((0, forms_1.effectiveFormStatus)("scheduled", schedule, at("2026-11-05T10:00:00.000Z")), "closed");
    // ເປີດດຽວນີ້ + ຕັ້ງເວລາປິດ
    strict_1.default.equal((0, forms_1.effectiveFormStatus)("open", { closeAt: schedule.closeAt }, at("2026-11-05T09:59:00.000Z")), "open");
    strict_1.default.equal((0, forms_1.effectiveFormStatus)("open", { closeAt: schedule.closeAt }, at("2026-11-05T10:00:01.000Z")), "closed");
    // ເປີດ/ປິດເອງ (ບໍ່ມີເວລາ)
    strict_1.default.equal((0, forms_1.effectiveFormStatus)("open", undefined, at("2030-01-01T00:00:00.000Z")), "open");
    strict_1.default.equal((0, forms_1.effectiveFormStatus)("closed", { closeAt: "2099-01-01T00:00:00.000Z" }, at("2026-01-01T00:00:00.000Z")), "closed");
    strict_1.default.equal((0, forms_1.effectiveFormStatus)("draft", schedule, at("2026-11-03T00:00:00.000Z")), "draft");
    strict_1.default.equal((0, forms_1.effectiveFormStatus)("delete", undefined, at("2026-11-03T00:00:00.000Z")), "draft");
    // scheduled ທີ່ບໍ່ມີ openAt = ເປີດ
    strict_1.default.equal((0, forms_1.effectiveFormStatus)("scheduled", {}, at("2026-11-03T00:00:00.000Z")), "open");
});
const branchSections = [
    {
        id: "s1",
        title: "ທົ່ວໄປ",
        questions: [
            {
                id: "trained",
                type: "radio",
                title: "ເຄີຍຝຶກບໍ?",
                required: true,
                branching: true,
                options: [
                    { id: "yes", label: "ເຄີຍ", goTo: "s2" },
                    { id: "no", label: "ບໍ່ເຄີຍ", goTo: "s3" },
                    { id: "skip", label: "ບໍ່ແນ່ໃຈ", goTo: forms_1.SUBMIT_TARGET },
                    { id: "default", label: "ອື່ນ" },
                ],
            },
        ],
    },
    { id: "s2", title: "ປະເມີນ", next: forms_1.SUBMIT_TARGET, questions: [{ id: "rate", type: "rating", title: "ໃຫ້ຄະແນນ", required: true }] },
    { id: "s3", title: "ຢາກຝຶກ", questions: [{ id: "topic", type: "shortText", title: "ຫົວຂໍ້", required: true }] },
    { id: "s4", title: "ສະເໜີແນະ", questions: [{ id: "note", type: "longText", title: "ໝາຍເຫດ", required: false }] },
];
(0, node_test_1.test)("visitedSections: ໄປຕາມຄຳຕອບ / section.next / ສົ່ງເລີຍ", () => {
    const ids = (answers) => (0, forms_1.visitedSections)(branchSections, answers).map((s) => s.id);
    strict_1.default.deepEqual(ids({ trained: "yes" }), ["s1", "s2"]);
    strict_1.default.deepEqual(ids({ trained: "no" }), ["s1", "s3", "s4"]);
    strict_1.default.deepEqual(ids({ trained: "skip" }), ["s1"]);
    // ຕົວເລືອກບໍ່ມີ goTo / ຍັງບໍ່ຕອບ → section ຖັດໄປ (ແລ້ວ s2.next = ສົ່ງ)
    strict_1.default.deepEqual(ids({ trained: "default" }), ["s1", "s2"]);
    strict_1.default.deepEqual(ids({}), ["s1", "s2"]);
});
(0, node_test_1.test)("nextSectionIndex: ຂ້າມກັບຫຼັງ / ເປົ້າໝາຍບໍ່ມີ → section ຖັດໄປ (ບໍ່ວົນ)", () => {
    const loop = [
        { id: "a", title: "", questions: [] },
        { id: "b", title: "", next: "a", questions: [] },
        { id: "c", title: "", next: "missing", questions: [] },
    ];
    strict_1.default.equal((0, forms_1.nextSectionIndex)(loop, 1, {}), 2);
    strict_1.default.equal((0, forms_1.nextSectionIndex)(loop, 2, {}), 3);
    strict_1.default.deepEqual((0, forms_1.visitedSections)(loop, {}).map((s) => s.id), ["a", "b", "c"]);
});
(0, node_test_1.test)("validateAnswers ກັບ visitedSections: ຂໍ້ບັງຄັບຂອງ section ທີ່ບໍ່ໄດ້ຜ່ານ ບໍ່ບັງຄັບ, ຄຳຕອບຂອງມັນຖືກຕັດ", () => {
    const answers = { trained: "yes", rate: 4, topic: "ບໍ່ຄວນສົ່ງມາ" };
    const clean = (0, forms_1.validateAnswers)((0, forms_1.visitedSections)(branchSections, answers), answers);
    strict_1.default.deepEqual(clean, { trained: "yes", rate: 4 });
});
(0, node_test_1.test)("toTimeLimitMinutes: ຄ່າບໍ່ຖືກ/ສູນ = 0, ປັດລົງ, ບໍ່ເກີນ 24 ຊົ່ວໂມງ", () => {
    strict_1.default.equal((0, forms_1.toTimeLimitMinutes)(undefined), 0);
    strict_1.default.equal((0, forms_1.toTimeLimitMinutes)("abc"), 0);
    strict_1.default.equal((0, forms_1.toTimeLimitMinutes)(-5), 0);
    strict_1.default.equal((0, forms_1.toTimeLimitMinutes)(20.7), 20);
    strict_1.default.equal((0, forms_1.toTimeLimitMinutes)(99999), 24 * 60);
});
(0, node_test_1.test)("attemptDeadline: ເລີ່ມ + ເວລາຕອບ, ແຕ່ບໍ່ເກີນເວລາປິດຟອມ", () => {
    const start = "2026-11-02T09:00:00.000Z"; // 16:00 ເວລາລາວ
    const at = (iso) => new Date(iso).getTime();
    strict_1.default.equal((0, forms_1.attemptDeadline)(start, 20, null), at("2026-11-02T09:20:00.000Z"));
    strict_1.default.equal((0, forms_1.attemptDeadline)(start, 20, "2026-11-04T10:00:00.000Z"), at("2026-11-02T09:20:00.000Z"));
    // ຟອມປິດ 17:00, ເລີ່ມ 16:50 → ໄດ້ 10 ນາທີ
    strict_1.default.equal((0, forms_1.attemptDeadline)("2026-11-02T09:50:00.000Z", 20, "2026-11-02T10:00:00.000Z"), at("2026-11-02T10:00:00.000Z"));
});
(0, node_test_1.test)("validateAnswers partial: ຂໍ້ບັງຄັບທີ່ບໍ່ໄດ້ຕອບ ຜ່ານ ແຕ່ຮູບແບບຜິດ ຍັງ throw", () => {
    strict_1.default.deepEqual((0, forms_1.validateAnswers)(sections, {}, { partial: true }), {});
    strict_1.default.throws(() => (0, forms_1.validateAnswers)(sections, { color: "nope" }, { partial: true }), isHttpsError("invalid-argument"));
});
(0, node_test_1.test)("salvageAnswers: ເກັບຂໍ້ທີ່ຖືກ, ຕັດຂໍ້ຜິດຮູບແບບ/id ແປກປອມ, ບໍ່ບັງຄັບຂໍ້ required", () => {
    strict_1.default.deepEqual((0, forms_1.salvageAnswers)(sections, { name: " A ", color: "nope", food: ["a", "zzz"], score: 3, ghost: "x" }), { name: "A", score: 3 });
    strict_1.default.deepEqual((0, forms_1.salvageAnswers)(sections, null), {});
    strict_1.default.deepEqual((0, forms_1.salvageAnswers)(sections, ["x"]), {});
});
const voteSections = [
    {
        id: "v",
        title: "ໂຫວດ",
        questions: [
            {
                id: "best",
                type: "employeeVote",
                title: "ພະນັກງານດີເດັນ",
                required: true,
                candidates: [
                    { uid: "u1", name: "A", department: "IT", jobTitle: "Dev" },
                    { uid: "u2", name: "B", department: "HR", jobTitle: "HR" },
                ],
            },
        ],
    },
];
(0, node_test_1.test)("validateAnswers employeeVote: ໂຫວດຄົນໃນລາຍຊື່ + ເຫດຜົນໄດ້, ຄົນນອກລາຍຊື່ / ຕົນເອງ / ບໍ່ຕອບ → invalid-argument", () => {
    strict_1.default.deepEqual((0, forms_1.validateAnswers)(voteSections, { best: { uid: "u2", reason: "  ດີ  " } }, { voterUid: "u1" }), {
        best: { uid: "u2", reason: "ດີ" },
    });
    const bad = (best, voterUid = "u9") => strict_1.default.throws(() => (0, forms_1.validateAnswers)(voteSections, { best }, { voterUid }), isHttpsError("invalid-argument"));
    bad({ uid: "u1", reason: "x" }, "u1");
    bad({ uid: "zzz", reason: "x" });
    bad(["u2"]);
    bad({ uid: "u2", reason: 5 });
    bad({ uid: "u2", reason: "x".repeat(1001) });
    strict_1.default.throws(() => (0, forms_1.validateAnswers)(voteSections, {}, { voterUid: "u9" }), isHttpsError("invalid-argument"));
});
(0, node_test_1.test)("validateAnswers employeeVote: ຄຳຖາມບັງຄັບ → ຕ້ອງມີເຫດຜົນ, ບໍ່ບັງຄັບ → ບໍ່ຕ້ອງມີ; ຄຳຕອບເກົ່າ (uid string) ຍັງອ່ານໄດ້", () => {
    strict_1.default.throws(() => (0, forms_1.validateAnswers)(voteSections, { best: { uid: "u2", reason: "   " } }, { voterUid: "u9" }), isHttpsError("invalid-argument"));
    strict_1.default.throws(() => (0, forms_1.validateAnswers)(voteSections, { best: "u2" }, { voterUid: "u9" }), isHttpsError("invalid-argument"));
    const optional = [Object.assign(Object.assign({}, voteSections[0]), { questions: [Object.assign(Object.assign({}, voteSections[0].questions[0]), { required: false })] })];
    strict_1.default.deepEqual((0, forms_1.validateAnswers)(optional, { best: "u2" }, { voterUid: "u9" }), { best: { uid: "u2", reason: "" } });
    strict_1.default.deepEqual((0, forms_1.validateAnswers)(optional, { best: { uid: "", reason: "x" } }, { voterUid: "u9" }), {});
});
(0, node_test_1.test)("salvageAnswers employeeVote: ຕັດການໂຫວດຕົນເອງອອກ, ເຫດຜົນບໍ່ບັງຄັບ (ໝົດເວລາ)", () => {
    strict_1.default.deepEqual((0, forms_1.salvageAnswers)(voteSections, { best: { uid: "u1", reason: "x" } }, "u1"), {});
    strict_1.default.deepEqual((0, forms_1.salvageAnswers)(voteSections, { best: { uid: "u2", reason: "" } }, "u1"), {
        best: { uid: "u2", reason: "" },
    });
});
(0, node_test_1.test)("vientianeDateOf: ວັນທີຕາມເວລາລາວ (UTC+7)", () => {
    // 23:50 ເວລາລາວ = 16:50 UTC ມື້ດຽວກັນ
    strict_1.default.equal((0, forms_1.vientianeDateOf)("2026-12-20T16:50:00.000Z"), "2026-12-20");
    // 18:00 UTC = 01:00 ມື້ຖັດໄປ ເວລາລາວ
    strict_1.default.equal((0, forms_1.vientianeDateOf)("2026-12-20T18:00:00.000Z"), "2026-12-21");
    strict_1.default.equal((0, forms_1.vientianeDateOf)(null), null);
    strict_1.default.equal((0, forms_1.vientianeDateOf)("bad"), null);
});
(0, node_test_1.test)("isMandatoryDueOn: ບັງຄັບຕອບ + ເປີດຢູ່ + ມື້ນີ້ຄືວັນທີປິດ", () => {
    const closeAt = "2026-12-20T16:50:00.000Z"; // 20/12 23:50 ເວລາລາວ
    const form = { status: "open", schedule: { closeAt }, settings: { mandatory: true } };
    const lastDay = new Date("2026-12-20T03:00:00.000Z"); // 20/12 10:00
    strict_1.default.equal((0, forms_1.isMandatoryDueOn)(form, "2026-12-20", lastDay), true);
    // ກ່ອນມື້ສຸດທ້າຍ → ບໍ່ບັງຄັບ
    strict_1.default.equal((0, forms_1.isMandatoryDueOn)(form, "2026-12-19", new Date("2026-12-19T03:00:00.000Z")), false);
    // ບໍ່ໄດ້ຕິດບັງຄັບຕອບ
    strict_1.default.equal((0, forms_1.isMandatoryDueOn)(Object.assign(Object.assign({}, form), { settings: {} }), "2026-12-20", lastDay), false);
    // admin ປິດຮັບຄຳຕອບເອງແລ້ວ
    strict_1.default.equal((0, forms_1.isMandatoryDueOn)(Object.assign(Object.assign({}, form), { status: "closed" }), "2026-12-20", lastDay), false);
    // ເລີຍເວລາປິດແລ້ວ
    strict_1.default.equal((0, forms_1.isMandatoryDueOn)(form, "2026-12-20", new Date("2026-12-20T17:00:00.000Z")), false);
    // ບໍ່ມີວັນທີປິດ
    strict_1.default.equal((0, forms_1.isMandatoryDueOn)(Object.assign(Object.assign({}, form), { schedule: {} }), "2026-12-20", lastDay), false);
});
// ---------- ກັ່ນຕອງເດືອນ ----------
const NOW = new Date("2026-12-17T03:00:00Z"); // 10:00 ເວລາລາວ
(0, node_test_1.test)("selectableFormMonths: ເດືອນນີ້ + ຍ້ອນຫຼັງ 3 ເດືອນ, ຂ້າມປີ", () => {
    strict_1.default.deepEqual((0, forms_1.selectableFormMonths)(NOW), ["2026-12", "2026-11", "2026-10", "2026-09"]);
    strict_1.default.deepEqual((0, forms_1.selectableFormMonths)(new Date("2027-01-31T17:30:00Z")), ["2027-02", "2027-01", "2026-12", "2026-11"]);
});
(0, node_test_1.test)("vientianeMonthRange: ຂອບເດືອນຕາມເວລາລາວ", () => {
    const r = (0, forms_1.vientianeMonthRange)("2026-12");
    strict_1.default.equal(new Date(r.startMs).toISOString(), "2026-11-30T17:00:00.000Z");
    strict_1.default.equal(new Date(r.endMs).toISOString(), "2026-12-31T17:00:00.000Z");
    strict_1.default.equal((0, forms_1.vientianeMonthRange)("2026-13"), null);
    strict_1.default.equal((0, forms_1.vientianeMonthRange)("bad"), null);
});
(0, node_test_1.test)("isFormInMonth: ຊ່ວງເປີດຄາບກ່ຽວກັບເດືອນ", () => {
    // ເປີດ ພ.ຈ ຍັງເປີດຢູ່ → ພ.ຈ ແລະ ທ.ວ, ບໍ່ແມ່ນ ຕ.ລ
    const open = { status: "open", openedAt: "2026-11-20T02:00:00Z" };
    strict_1.default.equal((0, forms_1.isFormInMonth)(open, "2026-11", NOW), true);
    strict_1.default.equal((0, forms_1.isFormInMonth)(open, "2026-12", NOW), true);
    strict_1.default.equal((0, forms_1.isFormInMonth)(open, "2026-10", NOW), false);
    // ເປີດ ກ.ຍ ປິດ ຕ.ລ → ກ.ຍ, ຕ.ລ ເທົ່ານັ້ນ
    const closed = { status: "closed", openedAt: "2026-09-25T02:00:00Z", closedAt: "2026-10-05T02:00:00Z" };
    strict_1.default.equal((0, forms_1.isFormInMonth)(closed, "2026-09", NOW), true);
    strict_1.default.equal((0, forms_1.isFormInMonth)(closed, "2026-10", NOW), true);
    strict_1.default.equal((0, forms_1.isFormInMonth)(closed, "2026-11", NOW), false);
    // ຮອດ closeAt ແລ້ວ (cron ຍັງບໍ່ປ່ຽນ status) → ນັບເປັນປິດ
    const expired = { status: "open", openedAt: "2026-10-01T02:00:00Z", schedule: { closeAt: "2026-10-31T16:50:00Z" } };
    strict_1.default.equal((0, forms_1.isFormInMonth)(expired, "2026-10", NOW), true);
    strict_1.default.equal((0, forms_1.isFormInMonth)(expired, "2026-11", NOW), false);
    // ປິດ 31/10 23:30 ເວລາລາວ = ຍັງເປັນ ຕ.ລ
    const lateClose = { status: "closed", openedAt: "2026-10-01T02:00:00Z", closedAt: "2026-10-31T16:30:00Z" };
    strict_1.default.equal((0, forms_1.isFormInMonth)(lateClose, "2026-11", NOW), false);
});
(0, node_test_1.test)("isFormInMonth: ລໍຖ້າເປີດ → ເດືອນປັດຈຸບັນ; ຮ່າງ → ບໍ່ສະແດງ", () => {
    const scheduled = { status: "scheduled", schedule: { openAt: "2027-01-05T01:00:00Z" } };
    strict_1.default.equal((0, forms_1.isFormInMonth)(scheduled, "2026-12", NOW), true);
    strict_1.default.equal((0, forms_1.isFormInMonth)(scheduled, "2026-11", NOW), false);
    strict_1.default.equal((0, forms_1.isFormInMonth)({ status: "draft", createdAt: "2026-12-01T00:00:00Z" }, "2026-12", NOW), false);
});
//# sourceMappingURL=forms.test.js.map