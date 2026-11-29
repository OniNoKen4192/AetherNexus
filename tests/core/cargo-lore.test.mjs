import assert from "node:assert/strict";
import test from "node:test";
import { cargoGraph, fallbackCargo, parseCargoLore } from "../../dist/core/cargo-lore.js";

const stream = (id, ...depends_on) => ({ stream_id: id, planet: { name: `Planet ${id}`, kind: "rocky" }, depends_on });
const entry = (id) => ({ stream_id: id, label: `${id} optics`, description: "Survey equipment." });
const parse = (cargo, ids = ["A", "B"]) => parseCargoLore(JSON.stringify({ cargo }), new Set(ids));

test("canonical linear graph retains upstream input signatures when a terminal is added", () => {
  const previous = cargoGraph([stream("A"), stream("B", "A")], "classic");
  const full = cargoGraph([stream("C", "B"), stream("B", "A"), stream("A")], "classic");
  assert.equal(full.complete, true);
  assert.deepEqual(full.nodes.map(({ stream_id, depends_on }) => [stream_id, depends_on]), [["A", []], ["B", ["A"]], ["C", ["B"]]]);
  assert.equal(cargoGraph(full.nodes.toReversed(), "classic").fingerprint, full.fingerprint);
  assert.notEqual(previous.fingerprint, full.fingerprint);
  for (const [id, signature] of previous.inputs) assert.equal(full.inputs.get(id), signature);
});

test("branching and convergence support independent products and multiple terminals", () => {
  const nodes = [stream("A"), stream("B"), stream("C", "B", "A"), stream("D", "A"), stream("E", "C"), stream("F")];
  const graph = cargoGraph(nodes, "classic");
  assert.equal(graph.complete, true);
  assert.deepEqual(graph.nodes.find((node) => node.stream_id === "C").depends_on, ["A", "B"]);
  const revised = cargoGraph(nodes.map((node) => node.stream_id === "B" ? { ...node, planet: { ...node.planet, name: "New B" } } : node), "classic");
  const affected = [...graph.inputs].filter(([id, signature]) => revised.inputs.get(id) !== signature).map(([id]) => id).sort();
  assert.deepEqual(affected, ["B", "C", "E"]);
});

test("single-node and empty graphs are complete, and unknown dependencies and cycles stay unresolved", () => {
  assert.equal(cargoGraph([], null).complete, true);
  assert.equal(cargoGraph([stream("A")], null).inputs.size, 1);
  for (const inputs of [[stream("A", "B")], [stream("A", "B"), stream("B", "A")], [stream("A"), stream("A")], [{ ...stream("A"), depends_on: null }]]) {
    const graph = cargoGraph([...inputs, stream("Z")], null);
    assert.equal(graph.complete, false);
    assert.deepEqual([...graph.inputs.keys()], ["Z"]);
  }
});

test("manifest validation checks membership, uniqueness, coverage, fields and plaintext", () => {
  assert.deepEqual(parse([entry("A"), { ...entry("B"), manufacturer: " Observatory Works ", designation: "OW-12" }]), [entry("A"), { ...entry("B"), manufacturer: "Observatory Works", designation: "OW-12" }]);
  assert.deepEqual(parse([], []), []);
  assert.equal(parseCargoLore("{", new Set(["A"])), null);
  for (const bad of [
    [entry("A"), entry("X")], [entry("A"), entry("A")], [entry("A")], [entry("A"), null],
    [entry("A"), { ...entry("B"), description: "" }], [entry("A"), { ...entry("B"), label: "x".repeat(101) }],
    [entry("A"), { ...entry("B"), label: "<script>" }], [entry("A"), { ...entry("B"), label: "x\u202E" }],
    [entry("A"), { ...entry("B"), depends_on: ["A"] }], [entry("A"), { ...entry("B"), description: undefined }],
  ]) assert.equal(parse(bad), null);
  assert.equal(parseCargoLore('{"cargo":[],"edges":[]}', new Set()), null);
});

test("fallback cargo is deterministic for each planet and independent of graph growth", () => {
  const cargo = fallbackCargo(stream("A"));
  assert.deepEqual(cargo, fallbackCargo(stream("A", "B")));
  assert.equal(cargo.stream_id, "A");
  assert.notEqual(cargo.label, fallbackCargo(stream("B")).label);
});
