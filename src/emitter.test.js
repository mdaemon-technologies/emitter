import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { runInNewContext } from "node:vm";
import { parse } from "acorn";

/* describe, it and expect are Vitest globals; vite.config.ts says why they
 * are not imported.
 *
 * This suite tests the built bundles. The CommonJS one is loaded through
 * Node's own require, the way a CommonJS consumer gets it. */
const Emitter = createRequire(import.meta.url)("../dist/emitter.cjs");
const HIGH_PRIORITY = Emitter.HIGH_PRIORITY;
const LOW_PRIORITY = Emitter.LOW_PRIORITY;

/**
 * An onError handler that rethrows. The emitter catches what a handler throws
 * and passes it to onError, whose default only logs it, so a failed expect
 * inside a handler would never fail its test. Rethrowing sends it out of
 * trigger to the test: a synchronous test fails with the assertion's own
 * message, and a test that waits on a handler rejects rather than timing out.
 * @param {*} error - what the handler threw
 */
const rethrow = error => { throw error; };

describe("Emitter tests", () => {
  /* A fresh emitter per test: a rethrown failure leaves trigger early, which
   * would otherwise leave that test's handlers registered for the next one. */
  let emitter;

  beforeEach(() => {
    emitter = new Emitter({ onError: rethrow });
  });

  describe("Emitter has method register", () => {
    it("is a function", () => {
      expect(typeof emitter.register).toBe("function");
    });

    it("returns undefined", () => new Promise(done => {
      expect(emitter.register()).toBe(undefined);
      expect(emitter.register("test1", output => {
        expect(output).toBe(true);
        emitter.unregister("test1");
        done();
      })).toBe(undefined);

      emitter.trigger("test1", true);
    }));

    it("creates an event", () => new Promise(done => {
      emitter.register("test2", output => {
        expect(output).toBe(true);
        emitter.unregister("test2");
        done();
      });

      emitter.trigger("test2", true);
    }));

    /* The assertions run once the promise resolves, not inside the handler's
     * branch, so they are not conditional. Reaching the second call at all
     * shows that unregistering namespace "2" left namespace "1" alone. */
    it("accepts an id as a second parameter to allow focused unregister", () => new Promise(done => {
      emitter.register("test3", "1", output => {
        if (output) {
          emitter.unregister("test3", "1");
          done(output);
          return;
        }

        emitter.unregister("test3", "2");

        emitter.trigger("test3", true);
      });

      emitter.trigger("test3", false);
    }).then(output => {
      expect(output).toBe(true);
      expect(emitter.isRegistered("test3", "1")).toBe(false);
    }));
  });

  describe("Emitter has method on", () => {
    it("is a function", () => {
      expect(typeof emitter.on).toBe("function");
    });

    it("is an alias for register", () => {
      expect(emitter.register === emitter.on).toBe(true);
    });
  });

  describe("Emitter has method subscribe", () => {
    it("is a function", () => {
      expect(typeof emitter.subscribe).toBe("function");
    });

    it("is an alias for register", () => {
      expect(emitter.register === emitter.subscribe).toBe(true);
    });
  });

  describe("Emitter has method once", () => {
    it("is a function", () => {
      expect(typeof emitter.once).toBe("function");
    });

    it("creates a one use event", () => new Promise(done => {
      emitter.once("test4", output => {
        expect(output).toBe(true);
        if (output) {
          done();
        }
      });

      expect(emitter.isRegistered("test4")).toBe(true);

      emitter.emit("test4", true);

      emitter.emit("test4", false);
    }));
  });

  describe("Emitter has method onMany", () => {
    it("is a function", () => {
      expect(typeof emitter.onMany).toBe("function");
    });

    it("accepts an object of events", () => new Promise(done => {
      emitter.onMany("temp", {
        "test5": out => { expect(out).toBe(true); emitter.offAll("temp"); done(); },
        "test6": out => { expect(out).toBe(true); }
      });

      emitter.emit("test6", true);
      emitter.emit("test5", true);
    }));
  });

  describe("Emitter has method unregister", () => {
    it("is a function", () => {
      expect(typeof emitter.unregister).toBe("function");
    });

    it("removes events from the events array and the oneTime array", () => {
      emitter.on("test7", () => {});
      expect(emitter.isRegistered("test7")).toBe(true);
      emitter.unregister("test7");
      expect(emitter.isRegistered("test7")).toBe(false);

      emitter.once("test8", () => {});
      expect(emitter.isRegistered("test8")).toBe(true);
      emitter.unregister("test8");
      expect(emitter.isRegistered("test8")).toBe(false);

      emitter.on("test9", "someId", () => {});
      expect(emitter.isRegistered("test9", "someId")).toBe(true);
      emitter.unregister("test9", "someId");
      expect(emitter.isRegistered("test9", "someId")).toBe(false);
    });
  });

  describe("Emitter has method off", () => {
    it("is a function", () => {
      expect(typeof emitter.off).toBe("function");
    });

    it("is an alias for unregister", () => {
      expect(emitter.unregister === emitter.off).toBe(true);
    });

    it("removes a single handler when one is given", () => {
      const calls = [];
      const first = () => calls.push("first");
      const second = () => calls.push("second");

      emitter.on("test9b", "someId", first);
      emitter.on("test9b", "someId", second);
      emitter.off("test9b", "someId", first);
      emitter.trigger("test9b");

      expect(calls).toEqual(["second"]);
      emitter.off("test9b", "someId");
    });
  });

  describe("Emitter has method unsubscribe", () => {
    it("is a function", () => {
      expect(typeof emitter.unsubscribe).toBe("function");
    });

    it("is an alias for unregister", () => {
      expect(emitter.unregister === emitter.unsubscribe).toBe(true);
    });
  });

  describe("Emitter has method offAll", () => {
    it("is a function", () => {
      expect(typeof emitter.offAll).toBe("function");
    });

    it("removes all events of the matching id from the events array", () => {
      emitter.on("test10", "removeId", () => {});
      emitter.on("test11", "removeId", () => {});

      expect(emitter.isRegistered("test10", "removeId")).toBe(true);
      expect(emitter.isRegistered("test11", "removeId")).toBe(true);

      emitter.offAll("removeId");

      expect(emitter.isRegistered("test10", "removeId")).toBe(false);
      expect(emitter.isRegistered("test11", "removeId")).toBe(false);
    });
  });

  describe("Emitter has method trigger", () => {
    it("is a function", () => {
      expect(typeof emitter.trigger).toBe("function");
    });

    it("triggers an event", () => new Promise(done => {
      emitter.once("test12", out => {
        expect(out).toBe(true);
        done();
      });

      emitter.trigger("test12", true);
    }));
  });

  describe("Emitter has method emit", () => {
    it("is a function", () => {
      expect(typeof emitter.emit).toBe("function");
    });

    it("is an alias for trigger", () => {
      expect(emitter.trigger === emitter.emit).toBe(true);
    });
  });

  describe("Emitter has method publish", () => {
    it("is a function", () => {
      expect(typeof emitter.publish).toBe("function");
    });

    it("is an alias for trigger", () => {
      expect(emitter.trigger === emitter.publish).toBe(true);
    });
  });

  describe("Emitter has method propagate", () => {
    it("is a function", () => {
      expect(typeof emitter.propagate).toBe("function");
    });

    it("triggers 'trigger' with data as the first parameter", () => new Promise(done => {
      emitter.once("test13", out => {
        expect(out).toBe(true);
        done();
      });

      emitter.propagate(true, "test13");
    }));
  });

  describe("Emitter has method isRegistered", () => {
    it("is a function", () => {
      expect(typeof emitter.isRegistered).toBe("function");
    });

    it("tests for registered events", () => {
      emitter.once("test14", () => {});
      emitter.on("test15", () => { });
      emitter.on("test16", "testID", () => {});

      expect(emitter.isRegistered("test14")).toBe(true);
      expect(emitter.isRegistered("test15")).toBe(true);
      expect(emitter.isRegistered("test16", "testID")).toBe(true);

      emitter.off("test14");
      emitter.off("test15");
      emitter.off("test16", "testID");

      expect(emitter.isRegistered("test14")).toBe(false);
      expect(emitter.isRegistered("test15")).toBe(false);
      expect(emitter.isRegistered("test16", "testID")).toBe(false);
    });
  });

  describe("Emitter accepts a config object with maxListeners and maxOnceListeners properties", () => {
    const emitterTest = new Emitter({ maxListeners: 10, maxOnceListeners: 100 });
    it("is an object", () => {
      expect(typeof emitterTest.config).toBe("object");
      expect(emitterTest.config.maxListeners).toBe(10);
      expect(emitterTest.config.maxOnceListeners).toBe(100);
    });
  });

  describe("Emitter has a priority option in each Event", () => {
    it("is the last parameter when registering an event and defaults to NORMAL_PRIORITY, so handlers run high, normal, low", () => {
      const order = [];
      emitter.on("test", "LOW", () => order.push("LOW"), LOW_PRIORITY);
      emitter.on("test", "NORMAL", () => order.push("NORMAL"));
      emitter.on("test", "HIGH", () => order.push("HIGH"), HIGH_PRIORITY);

      emitter.emit("test");
      expect(order).toEqual(["HIGH", "NORMAL", "LOW"]);
    });
  });
});

/* What the published bundles promise, independent of the tool that builds
 * them: the shape of each format's export, ES5 syntax for the CommonJS and
 * UMD bundles, where their "use strict" sits, and minified output. */
describe("built bundles", () => {
  /**
   * Reads a built bundle's source.
   * @param {string} name - the file name in dist/
   * @returns {string} the bundle's code
   */
  const bundle = name => readFileSync(new URL("../dist/" + name, import.meta.url), "utf8");

  /**
   * Returns the directive strings ("use strict") that open a statement list.
   * @param {Array<object>} body - the statements of a program or function body
   * @returns {Array<string>} the directives, in order
   */
  const directivesOf = body => {
    const directives = [];
    for (let idx = 0, iMax = body.length; idx < iMax; idx += 1) {
      if (body[idx].type !== "ExpressionStatement" || typeof body[idx].directive !== "string") {
        break;
      }

      directives.push(body[idx].directive);
    }

    return directives;
  };

  /**
   * Finds the factory function a UMD bundle passes to its wrapper, in the
   * minified form `!function(root, factory){...}(this, function(){...})`.
   * @param {object} program - the parsed UMD bundle
   * @returns {object} the factory's FunctionExpression node
   */
  const umdFactoryOf = program => {
    const last = program.body[program.body.length - 1];
    expect(last.type).toBe("ExpressionStatement");

    let call = last.expression;
    if (call.type === "UnaryExpression") {
      call = call.argument;
    }

    expect(call.type).toBe("CallExpression");
    const factory = call.arguments[call.arguments.length - 1];
    expect(factory.type).toBe("FunctionExpression");
    return factory;
  };

  /**
   * Checks that a constructor is a working Emitter with its priority statics.
   * @param {Function} Ctor - the constructor a bundle exported
   */
  const expectWorkingEmitter = Ctor => {
    expect(typeof Ctor).toBe("function");
    expect(Ctor.HIGH_PRIORITY).toBe(2);
    expect(Ctor.NORMAL_PRIORITY).toBe(1);
    expect(Ctor.LOW_PRIORITY).toBe(0);

    const emitter = new Ctor();
    const calls = [];
    emitter.on("app.*", data => calls.push(data));
    emitter.emit("app.ready", 7);
    expect(calls).toEqual([7]);
  };

  it("every file package.json points at exists in dist/", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
    const targets = [pkg.main, pkg.module, pkg.common, pkg.typings, ...Object.values(pkg.exports["."])];

    for (let idx = 0, iMax = targets.length; idx < iMax; idx += 1) {
      expect(existsSync(new URL("../" + targets[idx].replace(/^\.\//, ""), import.meta.url)), targets[idx]).toBe(true);
    }
  });

  it("the CommonJS bundle exports the constructor itself, not { default }", () => {
    expectWorkingEmitter(Emitter);
    expect(Emitter.default).toBe(undefined);
  });

  it("the ES module bundle has the constructor as its default export", async () => {
    const mod = await import("../dist/emitter.mjs");
    expectWorkingEmitter(mod.default);
  });

  it("the UMD bundle defines a global Emitter when there is no module system", () => {
    const sandbox = {};
    runInNewContext(bundle("emitter.umd.js"), sandbox);
    expectWorkingEmitter(sandbox.Emitter);
  });

  /* Browsers older than globalThis (2019-2020) take the wrapper's `this`
   * fallback; the tests run in Node, so drop globalThis to cover that path. */
  it("the UMD bundle defines a global Emitter where there is no globalThis", () => {
    const sandbox = {};
    runInNewContext("delete globalThis.globalThis;\n" + bundle("emitter.umd.js"), sandbox);

    expect("globalThis" in sandbox).toBe(false);
    expectWorkingEmitter(sandbox.Emitter);
  });

  /* The legacy "main" field points at the UMD bundle, so tools that load it
   * as CommonJS get the constructor from this branch. */
  it("the UMD bundle sets module.exports to the constructor under CommonJS", () => {
    const module = { exports: {} };
    const sandbox = { module, exports: module.exports };
    runInNewContext(bundle("emitter.umd.js"), sandbox);

    expect(sandbox.Emitter).toBe(undefined);
    expectWorkingEmitter(module.exports);
  });

  it("the UMD bundle hands its factory to an AMD define", () => {
    let factory = null;

    /**
     * A stand-in AMD define that keeps the factory it is handed.
     * @param {...*} args - the dependency list, if any, then the factory
     */
    const define = (...args) => { factory = args[args.length - 1]; };
    define.amd = {};

    const sandbox = { define };
    runInNewContext(bundle("emitter.umd.js"), sandbox);

    expect(sandbox.Emitter).toBe(undefined);
    expectWorkingEmitter(factory());
  });

  it.each(["emitter.cjs", "emitter.umd.js"])("%s parses as ES5", name => {
    expect(() => parse(bundle(name), { ecmaVersion: 5 })).not.toThrow();
  });

  it("the CommonJS bundle opens with \"use strict\"", () => {
    const program = parse(bundle("emitter.cjs"), { ecmaVersion: 5 });
    expect(directivesOf(program.body)).toEqual(["use strict"]);
  });

  /* A "use strict" at the top of the UMD file would apply to everything after
   * it when the file is concatenated or minified together with other scripts,
   * so it must sit inside the factory function. */
  it("the UMD bundle keeps \"use strict\" inside its factory, not at the top of the file", () => {
    const program = parse(bundle("emitter.umd.js"), { ecmaVersion: 5 });
    expect(directivesOf(program.body)).toEqual([]);
    expect(directivesOf(umdFactoryOf(program).body.body)).toEqual(["use strict"]);
  });

  it.each(["emitter.cjs", "emitter.mjs", "emitter.umd.js"])("%s is minified onto one line", name => {
    expect(bundle(name).trim().split("\n")).toHaveLength(1);
  });
});