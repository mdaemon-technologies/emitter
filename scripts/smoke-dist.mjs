/*
 * Loads each built bundle in dist/ the way a consumer does and checks that it
 * works. The Vitest suites need Node 22.12 or later, but the package supports
 * Node 18, so CI runs this dependency-free script on the Node versions the
 * test tooling cannot run on. It uses only APIs Node 18 has.
 *
 * Usage: node scripts/smoke-dist.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";

const dist = new URL("../dist/", import.meta.url);

/**
 * Checks that a bundle's export is a working Emitter constructor.
 * @param {string} label - the bundle being checked, for the report
 * @param {Function} Emitter - the constructor the bundle exported
 */
function check(label, Emitter) {
  assert.equal(typeof Emitter, "function", label + ": the export is not a constructor");
  assert.equal(Emitter.HIGH_PRIORITY, 2, label + ": HIGH_PRIORITY");
  assert.equal(Emitter.NORMAL_PRIORITY, 1, label + ": NORMAL_PRIORITY");
  assert.equal(Emitter.LOW_PRIORITY, 0, label + ": LOW_PRIORITY");

  const emitter = new Emitter();
  const calls = [];
  emitter.on("app.*", "ns", (data, name) => calls.push(name + ":" + data));
  emitter.once("app.ready", (data) => calls.push("once:" + data));
  emitter.emit("app.ready", 1);
  emitter.emit("app.ready", 2);
  emitter.off("app.*", "ns");
  emitter.emit("app.ready", 3);

  assert.deepEqual(calls, ["app.ready:1", "once:1", "app.ready:2"], label + ": emit order");
  console.log("ok  " + label);
}

/* By package name (Node resolves a package's own name from inside it), so the
 * exports map's require and import conditions are exercised, not just the
 * files they point at. */
const required = createRequire(import.meta.url)("@mdaemon/emitter");
const imported = (await import("@mdaemon/emitter")).default;
check("@mdaemon/emitter (require)", required);
check("@mdaemon/emitter (import)", imported);
assert.notEqual(required, imported, "require and import resolved to the same bundle");

const umd = readFileSync(new URL("emitter.umd.js", dist), "utf8");

const sandbox = {};
runInNewContext(umd, sandbox);
check("emitter.umd.js (global)", sandbox.Emitter);

/* The legacy "main" field points at the UMD bundle, so a tool that loads it
 * as CommonJS takes the wrapper's module.exports branch. */
const module = { exports: {} };
runInNewContext(umd, { module, exports: module.exports });
check("emitter.umd.js (CommonJS)", module.exports);

console.log("Node " + process.version + ": every bundle works");
