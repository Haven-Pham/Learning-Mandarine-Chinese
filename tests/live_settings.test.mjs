// Regression test: Gist sync replaces S.settings with a fresh object (loadProgress).
// Writing, traps and listening keep a `saved` handle for the whole page; it must follow the
// current S.settings, or every answer after the first sync is written to a stale copy and lost.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function loadHelpers(file, getterName) {
  const src = fs.readFileSync(path.join(__dirname, "..", "js", file), "utf8");
  const grab = (name) => {
    const start = src.indexOf(`  function ${name}(`);
    assert.ok(start >= 0, `${name} not found in ${file}`);
    let depth = 0;
    for (let i = src.indexOf("{", start); i < src.length; i++) {
      if (src[i] === "{") depth++;
      else if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
    }
    throw new Error(`unbalanced ${name}`);
  };
  const code = [
    "const isPlainObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);",
    grab("liveSaved"),
    grab(getterName),
    `({ liveSaved, get: ${getterName} });`,
  ].join("\n");
  return vm.runInNewContext(code, { Reflect, Object, Number, Proxy });
}

for (const [file, getter, bucket] of [
  ["traps.js", "getTrapsSaved", "dailyDone"],
  ["listening.js", "getListeningSaved", "completed"],
  ["writing.js", "getWritingSaved", "completed"],
]) {
  test(`${file}: progress recorded after a sync lands in the current S.settings`, () => {
    const { liveSaved, get } = loadHelpers(file, getter);
    const S = { settings: {} };
    const saved = liveSaved(() => get(S));

    saved[bucket]["before-sync"] = 1;
    assert.equal(S.settings[Object.keys(S.settings)[0]][bucket]["before-sync"], 1);

    // Sync: loadProgress replaces the whole settings object with the merged copy from storage.
    S.settings = JSON.parse(JSON.stringify(S.settings));
    saved[bucket]["after-sync"] = 2;
    const sub = Object.values(S.settings)[0];
    assert.equal(sub[bucket]["before-sync"], 1);
    assert.equal(sub[bucket]["after-sync"], 2, "answer after sync must reach the live settings object");

    // Reassigning a whole field also goes to the live object.
    saved[bucket] = Object.assign({}, saved[bucket], { replaced: 3 });
    assert.equal(Object.values(S.settings)[0][bucket].replaced, 3);
    assert.ok(Object.keys(saved).includes(bucket));
  });
}
