import { test } from "node:test";
import assert from "node:assert/strict";
import { BUILTIN } from "../../dist/core/catalogue/builtin.js";
import { pickFormation } from "../../dist/core/catalogue/pick.js";
import { mulberry32 } from "../../dist/core/rng.js";

const surveyIds = new Set(["survey-probe", "survey-cutter", "deep-range-surveyor", "survey-flotilla"]);

test("catalogue-survey: every built-in weight selects only matching survey formations", () => {
  for (const weight of ["light", "standard", "heavy"]) {
    for (let seed = 0; seed < 50; seed++) {
      const picked = pickFormation(BUILTIN, { job: "survey", weight, faction: "anthropic" }, mulberry32(seed));
      assert.notEqual(picked.id, "plain");
      assert.ok(surveyIds.has(picked.id));
      assert.ok(BUILTIN.formations.find((entry) => entry.id === picked.id)?.weights.includes(weight));
    }
  }
});

test("catalogue-survey: built-in survey formation data is exact", () => {
  const expected = [
    { id: "survey-probe", name: "Survey probe", job: "survey", weights: ["light"], vessels: [{ hull: "probe", count: 1, role: "lead" }] },
    { id: "survey-cutter", name: "Survey cutter", job: "survey", weights: ["standard"], vessels: [{ hull: "survey-cutter", count: 1, role: "lead" }] },
    { id: "deep-range-surveyor", name: "Deep-range surveyor", job: "survey", weights: ["heavy"], vessels: [{ hull: "surveyor", count: 1, role: "lead" }, { hull: "tender", count: 1, role: "escort" }] },
    { id: "survey-flotilla", name: "Survey flotilla", job: "survey", weights: ["heavy"], vessels: [{ hull: "surveyor", count: 1, role: "lead" }, { hull: "probe", count: 3, role: "escort" }] },
  ];
  const actual = BUILTIN.formations.filter((entry) => surveyIds.has(entry.id));
  assert.deepEqual(actual, expected);
  const forbidden = [`${"fre"}ighter`, `${"car"}rier`];
  assert.ok(actual.flatMap((entry) => entry.vessels).every((vessel) => forbidden.every((word) => !vessel.hull.includes(word))));
});

test("catalogue-survey: existing jobs never select survey formations", () => {
  for (const job of ["delivery", "customs", "transfer"]) {
    for (const weight of ["light", "standard", "heavy"]) {
      for (let seed = 0; seed < 50; seed++) {
        const picked = pickFormation(BUILTIN, { job, weight, faction: "anthropic" }, mulberry32(seed));
        assert.ok(!surveyIds.has(picked.id));
      }
    }
  }
});
