import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { WORDS } from "../dist/core/words.js";

// The Bridge cannot import src/core/words.ts, so web/src/labels.ts carries its own copy of the maps.
test("the page and the server show the same word for every stored identifier", async () => {
  const source = await readFile("web/src/labels.ts", "utf8");
  const start = source.indexOf("= {", source.indexOf("export const WORDS")) + 2;
  const end = source.indexOf("\n};", start) + 2;
  const page = new Function(`return (${source.slice(start, end)});`)();
  assert.deepEqual(page, WORDS);
});

test("no shown word is a stored identifier", () => {
  for (const words of Object.values(WORDS)) for (const shown of Object.values(words)) assert.doesNotMatch(shown, /_/);
});
