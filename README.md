# @mdaemon/emitter

[![npm](https://img.shields.io/npm/v/@mdaemon/emitter?color=blue)](https://www.npmjs.com/package/@mdaemon/emitter)
[![license](https://img.shields.io/npm/l/@mdaemon/emitter?color=green)](LICENSE)
[![node](https://img.shields.io/node/v/@mdaemon/emitter)](https://nodejs.org)
[![install size](https://img.shields.io/npm/unpacked-size/@mdaemon/emitter)](https://packagephobia.com/result?p=@mdaemon/emitter)
[![CI](https://github.com/mdaemon-technologies/emitter/actions/workflows/node.js.yml/badge.svg)](https://github.com/mdaemon-technologies/emitter/actions/workflows/node.js.yml)

A dependency-free event emitter / publish-subscribe library, used by MDaemon
Webmail. It supports namespaces, priorities, one-time handlers and wildcard
event names. It runs on Node 18 and later, and its CommonJS and UMD bundles are
ES5, so they also run in browsers without transpiling.

## Install

```bash
npm install @mdaemon/emitter
```

## Usage

### ES modules
```js
import Emitter from "@mdaemon/emitter";
```

### CommonJS
```js
const Emitter = require("@mdaemon/emitter");
```

### Browser (UMD)
```html
<script type="text/javascript" src="/path_to_modules/dist/emitter.umd.js"></script>
```

The UMD bundle defines a global `Emitter`. Under an AMD loader such as
RequireJS, it defines an anonymous module instead.

### TypeScript

Typings are included. Besides the default `Emitter` class, the package exports
the `Callback`, `IEmitterConfig`, `IEvent`, `WarningHandler`, `ErrorHandler`
and `UnregisterArgs` types. `UnregisterArgs` is the type of the arguments
`unregister` takes after the name, for a subclass that overrides it.

```ts
import Emitter, { type IEmitterConfig } from "@mdaemon/emitter";
```

## Emitter

```js
/* this is more typically used as a prototype for a class or object
 * class Messages extends Emitter {}
 *
 * or
 * 
 * function Messages() { 
 *   Object.assign(this, new Emitter());
 * }
 *
 * a subclass that overrides a method should pass every argument on, for
 * example unregister(name, ...args) { super.unregister(name, ...args); }
 * (in TypeScript, ...args: UnregisterArgs). Otherwise off(name, namespace,
 * handler) loses the handler and removes every handler for that name in the
 * namespace, and off(name, handler, namespace) loses the namespace and
 * removes the handler from "all"
 */

// every option may be omitted, and the config is frozen once set
const emitter = new Emitter({
    // the most handlers, and one-time handlers, a single event name may have
    maxListeners: 20,     // defaults to 50
    maxOnceListeners: 40, // defaults to 50

    // called when a limit is reached and a handler is turned away, or when
    // off(name, namespace, handler) is given a handler that is not a function.
    // defaults to console.warn
    onWarning: (message) => { console.warn(message); },

    // called when a handler throws. defaults to console.error
    onError: (error, name) => { console.error(name, error); }
});

emitter.on("test", "namespace", (input) => {
    console.log(input); 
});

emitter.emit("test", "this is a test");
// this is a test

emitter.off("test", "namespace");

emitter.emit("test", "this will go nowhere");

// if you pass a function as the second parameter, the function will be registered as part of an "all" namespace
emitter.on("test", (input) => {
    console.log(input, "this gets called"); 
});

emitter.emit("test", "calling all");
// calling all this gets called

// without a namespace, off removes the handlers in the "all" namespace.
// "all" is the default namespace, not a wildcard, so handlers registered
// under any other namespace stay registered
emitter.off("test");

// registering more than once against the same name and namespace keeps every
// handler. They are called in priority order (see below), and handlers with
// the same priority are called in the order they were registered
emitter.on("queued", "namespace", () => { console.log("first"); });
emitter.on("queued", "namespace", () => { console.log("second"); });

emitter.emit("queued");
// first
// second

// off removes every handler for that name and namespace
emitter.off("queued", "namespace");

// pass the handler to remove just that one. It goes where register takes it:
// off(name, func), off(name, func, namespace) or off(name, namespace, func).
// Without a namespace only the "all" namespace is searched, as with off(name)
const announce = () => { console.log("announce"); };
const audit = () => { console.log("audit"); };

emitter.on("saved", announce);
emitter.on("saved", audit);
emitter.off("saved", announce);

emitter.emit("saved");
// audit

// this also cancels a once handler before it fires. During an emit, a
// regular handler that is removed still runs in that emit, but a once handler
// removed by a regular handler does not
const firstSave = () => { console.log("first save"); };
emitter.once("saved", firstSave);
emitter.off("saved", firstSave);

emitter.emit("saved");
// audit

// an undefined or null handler counts as none, so off("saved", undefined)
// is off("saved") and removes every "saved" handler in the "all" namespace:
// check a handler variable before passing it. Any other handler that is not a
// function removes nothing and is reported to onWarning, so that mistake
// cannot remove the event's other handlers
emitter.off("saved", "namespace", "audit");
// The handler to remove from event saved is not a function, so nothing was removed

emitter.off("saved", audit);

// event names may contain wildcards: "*" matches any run of characters and
// "?" matches exactly one. The whole name has to match, so "user.*" matches
// "user.created" but not "superuser.created". Every handler is called with
// the emitted data and the name that was emitted
emitter.on("user.*", (input, name) => {
    console.log(name, input);
});

emitter.emit("user.created", "a new user");
// user.created a new user

// off and isRegistered take the name exactly as it was registered, so a
// wildcard handler is removed by its pattern, not by a name it matches
emitter.off("user.*");

// your flavor of pub/sub may vary
// emitter.register === emitter.on === emitter.subscribe 
// emitter.unregister === emitter.off === emitter.unsubscribe
// emitter.trigger === emitter.emit === emitter.publish

emitter.once("only-receive-this-once", (input) => {
    console.log(input); 
});

emitter.trigger("only-receive-this-once", "this was received once, and then removed from memory");
// this was received once, and then removed from memory

// once also accepts a namespace, so a one-time handler can be cleaned up
// before it ever fires
emitter.once("may-never-happen", "namespace", (input) => {
    console.log(input);
});

emitter.offAll("namespace");

// a handler that throws is reported to onError and does not stop the
// handlers that come after it, or surface at the emit call
emitter.on("risky", () => { throw new Error("this is contained"); });
emitter.on("risky", () => { console.log("this still runs"); });

emitter.emit("risky");
// risky Error: this is contained    <- from onError
// this still runs

// registering without a function throws, rather than failing later on emit
try {
    emitter.on("oops", "namespace");
} catch (e) {
    console.log(e.message);
    // The handler registered for event oops must be a function
}

// an empty namespace means the default "all", the same as leaving it out
emitter.on("blank", "", () => { console.log("blank"); });
emitter.isRegistered("blank");
// true
emitter.off("blank");

// onMany allows you to register/subscribe multiple items at once
emitter.onMany("namespace", {
    "test": (input) => { console.log("test", input); },
    "test2": (input) => { console.log("test2", input); }
});

emitter.emit("test", "my test");
// test my test

emitter.emit("test2", "another test");
// test2 another test

// isRegistered checks if an event+namespace combination is registered
emitter.isRegistered("test2", "namespace");
// true

// propagate is a reverse parameter of trigger/emit/publish
emitter.propagate("another test", "test2");
// test2 another test

// its parameters are the ones a handler receives, and every method is bound
// to its emitter, so propagate can forward events from another emitter
const source = new Emitter();
source.on("test2", emitter.propagate);

source.emit("test2", "forwarded");
// test2 forwarded

// offAll will remove all subscriptions for a given namespace
// (offAll("") removes only the handlers registered with "", and likewise for
// undefined and null, so offAll() never clears the default "all" namespace)
emitter.offAll("namespace");

emitter.emit("test", "nothing will be logged");

// a priority can be added as the last parameter. Higher numbers are called
// first; Emitter.HIGH_PRIORITY, Emitter.NORMAL_PRIORITY (the default) and
// Emitter.LOW_PRIORITY are provided
emitter.on("test3", "namespace", () => {
    console.log("this will be logged last");
}, Emitter.LOW_PRIORITY);

emitter.on("test3", "namespace", () => {
    console.log("this will be logged first");
}, Emitter.HIGH_PRIORITY);

emitter.emit("test3");
// this will be logged first
// this will be logged last

// when the handler comes second, the third parameter may be a priority or a
// namespace
emitter.on("test4", () => {
    console.log("high priority, in the all namespace");
}, Emitter.HIGH_PRIORITY);

emitter.on("test4", () => {
    console.log("normal priority, in namespace");
}, "namespace");

emitter.emit("test4");
// high priority, in the all namespace
// normal priority, in namespace

// once registrations do not have a priority, because the event will only execute once

// getEvents returns the regular (not one-time) handlers an event name would
// call, in the order they would be called
emitter.getEvents("test3").map((ev) => ev.priority);
// [ 2, 0 ]

// emit calls the regular handlers first, then the one-time handlers in the
// order they were registered. triggerOneTime calls and removes only the
// one-time handlers for an event
emitter.on("mixed", () => { console.log("regular handler"); });
emitter.once("mixed", () => { console.log("one-time handler"); });

emitter.triggerOneTime("mixed");
// one-time handler

emitter.emit("mixed");
// regular handler

// config returns the frozen configuration, with any defaults filled in
emitter.config.maxListeners;
// 20
```

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## License

Published under the [LGPL-2.1](LICENSE) license.

Published by **MDaemon Technologies, Ltd.**  
Simple Secure Email  
[https://www.mdaemon.com](https://www.mdaemon.com)
