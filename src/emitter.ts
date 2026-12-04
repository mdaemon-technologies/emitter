/*
*    Copyright (C) 1998-2023  MDaemon Technologies, Ltd.
*
*    This library is free software; you can redistribute it and/or
*    modify it under the terms of the GNU Lesser General Public
*    License as published by the Free Software Foundation; either
*    version 2.1 of the License, or (at your option) any later version.
*
*    This library is distributed in the hope that it will be useful,
*    but WITHOUT ANY WARRANTY; without even the implied warranty of
*    MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the GNU
*    Lesser General Public License for more details.
*
*    You should have received a copy of the GNU Lesser General Public
*    License along with this library; if not, write to the Free Software
*    Foundation, Inc., 51 Franklin Street, Fifth Floor, Boston, MA  02110-1301
*    USA
*/

import is from "./is";

type Callback = (...args: any) => void;

type WarningHandler = (message: string) => void;
type ErrorHandler = (error: any, name: string) => void;

interface IEvent {
  name: string;
  namespace: string;
  func: Callback;
  priority: number;
}

interface IEmitterConfig {
  readonly maxListeners: number;
  readonly maxOnceListeners: number;
  readonly onWarning: WarningHandler;
  readonly onError: ErrorHandler;
}

interface IMany {
  [key: string]: Callback;
}

type RegisterFn = (name: string, arg1: Callback | string, arg2?: Callback | string | number, arg3?: number) => void;
/* A rest parameter of tuples rather than overloads, matching dist/emitter.d.ts,
 * so that a subclass can still override unregister(name, namespace?). */
type UnregisterArgs =
  | [namespace?: string]
  | [func: Callback, namespace?: string]
  | [namespace: string | undefined, func: Callback];
type UnregisterFn = (name: string, ...args: UnregisterArgs) => void;
type TriggerFn = (name: string, data?: any) => void;

const MAX_LISTENERS = 50;
const DEFAULT_NAMESPACE = "all";

const HIGH_PRIORITY = 2;
const NORMAL_PRIORITY = 1;
const LOW_PRIORITY = 0;

/**
 * The default warning sink, used when no onWarning handler is configured.
 *
 * @param {string} message - The warning to report.
 */
function defaultWarningHandler(message: string): void {
  console.warn(message);
}

/**
 * The default error sink, used when no onError handler is configured.
 *
 * @param {*} error - The value thrown by an event handler.
 * @param {string} name - The name of the event being emitted.
 */
function defaultErrorHandler(error: any, name: string): void {
  console.error(`Error thrown by a handler for event ${name}`, error);
}

/**
 * Tests an event name against a pattern in which "*" matches any run of
 * characters and "?" matches exactly one.
 *
 * The whole name has to match the whole pattern, so "user.*" matches
 * "user.created" but not "superuser.created". Every other character is
 * literal, so a name such as "price(usd)*" needs no escaping.
 *
 * Worst case is O(pattern × name) however many wildcards the pattern holds. A
 * compiled regular expression backtracks polynomially on patterns such as
 * "*a*a*a*b", so a long emitted name could stall the thread.
 *
 * @param {string} pattern - The registered name, containing wildcards.
 * @param {string} name - The name being emitted.
 * @returns {boolean} True when the whole name matches the whole pattern.
 */
function globMatches(pattern: string, name: string): boolean {
  let patIdx = 0;
  let nameIdx = 0;
  let starIdx = -1;
  let starNameIdx = 0;

  while (nameIdx < name.length) {
    const char = pattern.charAt(patIdx);
    if (char === "*") {
      /* Remember the star and first try letting it match nothing. */
      starIdx = patIdx;
      starNameIdx = nameIdx;
      patIdx += 1;
    }
    else if (patIdx < pattern.length && (char === "?" || char === name.charAt(nameIdx))) {
      patIdx += 1;
      nameIdx += 1;
    }
    else if (starIdx !== -1) {
      /* Mismatch: let the last star absorb one more character and retry. */
      starNameIdx += 1;
      nameIdx = starNameIdx;
      patIdx = starIdx + 1;
    }
    else {
      return false;
    }
  }

  while (pattern.charAt(patIdx) === "*") {
    patIdx += 1;
  }

  return patIdx === pattern.length;
}

/**
 * Returns a configured listener limit, falling back to the default when the
 * supplied value is missing or not a usable number.
 *
 * @param {*} value - The configured value, which may be undefined.
 * @param {number} fallback - The default limit.
 * @returns {number} The limit to enforce.
 */
function toLimit(value: any, fallback: number): number {
  return is.number(value) && value >= 0 ? value : fallback;
}

/**
 * Returns a configured handler, falling back to the default when the supplied
 * value is missing or not a function.
 *
 * @param {*} value - The configured handler, which may be undefined.
 * @param {Function} fallback - The default handler.
 * @returns {Function} The handler to use.
 */
function toHandler(value: any, fallback: any): any {
  return is.func(value) ? value : fallback;
}

/**
 * Returns the namespace to use, falling back to the default when none, or an
 * empty one, was supplied.
 *
 * Only undefined, null and "" fall back. Any other value, falsy ones such as
 * 0 included, is kept, so registration and lookup agree on where a handler
 * lives.
 *
 * @param {string} [value] - The supplied namespace.
 * @returns {string} The namespace to use.
 */
function toNamespace(value?: string | null): string {
  return value === undefined || value === null || value === "" ? DEFAULT_NAMESPACE : value;
}

/**
 * Throws unless the supplied handler is a function.
 *
 * @param {string} name - The event name, used only for the error message.
 * @param {*} value - The supplied handler.
 * @throws {TypeError} When the value is not a function.
 */
function assertHandler(name: string, value: any): void {
  if (!is.func(value)) {
    throw new TypeError(`The handler registered for event ${name} must be a function`);
  }
}

/**
 * A registered event handler, along with whether its name contains wildcards.
 *
 * The wildcard check is made once at registration rather than on every emit.
 */
class EmitterEvent implements IEvent {
  name: string;
  namespace: string;
  func: Callback;
  priority: number;
  isWildcard: boolean;
  /* The namespace exactly as the caller gave it, before "", undefined and
   * null were read as "all". offAll() with one of those values matches on
   * this, so it removes what 3.1.0, which stored them as given, removed.
   * getEvents() hands these objects out, so it is defined non-enumerable in
   * the constructor; `declare` keeps either compiler from also emitting an
   * enumerable class field for it. */
  declare readonly _emitter_givenNamespace: any;

  /**
   * Creates a registration.
   *
   * @param {string} name - The event name, possibly a wildcard pattern.
   * @param {string} namespace - The namespace, with "", undefined and null already read as "all".
   * @param {Function} func - The handler.
   * @param {number} [priority] - The priority; NORMAL_PRIORITY when not a number.
   * @param {*} givenNamespace - The namespace exactly as the caller gave it, for offAll().
   */
  constructor(name: string, namespace: string, func: Callback, priority: number | undefined, givenNamespace: any) {
    this.name = name;
    this.namespace = namespace;
    this.func = func;
    this.priority = is.number(priority) ? priority : NORMAL_PRIORITY;
    this.isWildcard = name.indexOf("*") > -1 || name.indexOf("?") > -1;
    Object.defineProperty(this, "_emitter_givenNamespace", { value: givenNamespace });
  }

  /**
   * Tests whether this registration should fire for the emitted event name.
   *
   * @param {string} name - The name being emitted.
   * @returns {boolean} True when this handler matches.
   */
  matches(name: string): boolean {
    return this.isWildcard ? globMatches(this.name, name) : this.name === name;
  }
}

/**
 * Emitter class that handles event registration and triggering.
 *
 * Allows registering _emitter_events with a name and namespace, unregistering
 * _emitter_events, and triggering _emitter_events by name to call all
 * registered handlers. Also supports one-time event handlers that are removed
 * after being triggered once.
 *
 * Methods are declared on the prototype so that subclasses can override them,
 * and are bound to the instance in the constructor so that detached references
 * (for example passing emitter.propagate as a handler to another emitter, or
 * Object.assign(this, new Emitter())) continue to work. Binding reads through
 * the prototype chain, so a subclass override is picked up rather than shadowed.
 */
class Emitter {
  static HIGH_PRIORITY = HIGH_PRIORITY;
  static NORMAL_PRIORITY = NORMAL_PRIORITY;
  static LOW_PRIORITY = LOW_PRIORITY;

  private _emitter_config: IEmitterConfig;
  private _emitter_events: EmitterEvent[] = [];
  private _emitter_oneTime: EmitterEvent[] = [];

  /**
   * Provides an alias for register().
   */
  on: RegisterFn;
  /**
   * Provides an alias for register().
   */
  subscribe: RegisterFn;
  /**
   * Provides an alias for unregister().
   */
  off: UnregisterFn;
  /**
   * Provides an alias for unregister().
   */
  unsubscribe: UnregisterFn;
  /**
   * Provides an alias for trigger().
   */
  emit: TriggerFn;
  /**
   * Provides an alias for trigger().
   */
  publish: TriggerFn;

  constructor(config?: Partial<IEmitterConfig>) {
    /* Frozen so that the documented immutability of the config is real. Each
     * field falls back independently, so a partial config is safe. */
    this._emitter_config = Object.freeze({
      maxListeners: toLimit(config && config.maxListeners, MAX_LISTENERS),
      maxOnceListeners: toLimit(config && config.maxOnceListeners, MAX_LISTENERS),
      onWarning: toHandler(config && config.onWarning, defaultWarningHandler) as WarningHandler,
      onError: toHandler(config && config.onError, defaultErrorHandler) as ErrorHandler
    });

    this.getEvents = this.getEvents.bind(this);
    this.register = this.register.bind(this);
    this.once = this.once.bind(this);
    this.onMany = this.onMany.bind(this);
    this.unregister = this.unregister.bind(this);
    this.offAll = this.offAll.bind(this);
    this.triggerOneTime = this.triggerOneTime.bind(this);
    this.trigger = this.trigger.bind(this);
    this.propagate = this.propagate.bind(this);
    this.isRegistered = this.isRegistered.bind(this);

    /* The aliases are the same function object as the method they alias, which
     * is a documented part of the API (emitter.register === emitter.on). */
    this.on = this.register;
    this.subscribe = this.register;
    this.off = this.unregister;
    this.unsubscribe = this.unregister;
    this.emit = this.trigger;
    this.publish = this.trigger;
  }

  get config(): IEmitterConfig {
    return this._emitter_config;
  }

  /**
   * Counts the handlers already registered under an exact event name and
   * reports whether the supplied limit has been reached.
   *
   * @param {EmitterEvent[]} events - The list to count within.
   * @param {string} name - The exact event name.
   * @param {number} limit - The configured maximum.
   * @returns {boolean} True when no further handler should be added.
   */
  private reachedMax(events: EmitterEvent[], name: string, limit: number): boolean {
    let count = 0;
    for (let idx = 0, iMax = events.length; idx < iMax; idx += 1) {
      if (events[idx].name === name) {
        count += 1;
      }
    }

    return count >= limit;
  }

  /**
   * Calls each handler in turn, reporting anything they throw to the
   * configured onError handler.
   *
   * Handlers are isolated from one another: one that throws cannot stop the
   * rest of the list from being called, and cannot surface at the emit site.
   *
   * @param {IEvent[]} events - The handlers to call.
   * @param {string} name - The name of the event being emitted.
   * @param {*} data - The data to pass to the handlers.
   */
  private invokeAll(events: IEvent[], name: string, data: any): void {
    for (let idx = 0, iMax = events.length; idx < iMax; idx += 1) {
      try {
        events[idx].func(data, name);
      }
      catch (error) {
        this._emitter_config.onError(error, name);
      }
    }
  }

  /**
   * Resolves the handler and namespace from the overloaded argument forms
   * accepted by register() and once().
   *
   * @param {string} name - The event name, used only for the error message.
   * @param {string|Function} arg1 - The namespace, or the handler.
   * @param {Function} [arg2] - The handler, when a namespace was given.
   * @returns {Object} The resolved namespace, the handler, and the namespace as given.
   */
  private resolveHandler(name: string, arg1: Callback | string, arg2?: Callback): { namespace: string, callback: Callback, given: any } {
    const callback = is.func(arg1) ? arg1 as Callback : arg2 as Callback;

    assertHandler(name, callback);

    /* Normalized the same way unregister() and isRegistered() read it, so an
     * undefined, null or "" namespace lands in "all" where they will find it.
     * The value as given is kept for offAll(). */
    const given = is.func(arg1) ? DEFAULT_NAMESPACE : arg1;

    return { namespace: toNamespace(given as string), callback: callback, given: given };
  }

  /**
   * Removes every handler, one-time handlers included, that the predicate
   * selects.
   *
   * @param {Function} predicate - Returns true for each handler to remove.
   */
  private removeWhere(predicate: (ev: EmitterEvent) => boolean): void {
    this._emitter_events = this._emitter_events.filter((ev) => !predicate(ev));
    this._emitter_oneTime = this._emitter_oneTime.filter((ev) => !predicate(ev));
  }

  /**
   * Gets all _emitter_events that match the given name, in priority order.
   *
   * Returns a new array, so handlers are free to register or unregister while
   * the emit that produced it is still in progress.
   *
   * @param {string} name - The name of the _emitter_events to get.
   * @returns {IEvent[]} The array of matching _emitter_events.
   */
  getEvents(name: string): IEvent[] {
    const evs: IEvent[] = [];

    for (let idx = 0, iMax = this._emitter_events.length; idx < iMax; idx += 1) {
      if (this._emitter_events[idx].matches(name)) {
        evs.push(this._emitter_events[idx]);
      }
    }

    return evs;
  }

  /**
   * Registers an event handler.
   *
   * Every call adds a handler; registering twice under the same name and
   * namespace leaves both handlers in place.
   *
   * @param {string} name - The name of the event.
   * @param {string|Function} arg1 - The namespace of the event, or the handler function if no namespace is provided.
   * @param {Function|string|number} [arg2] - The handler function, the namespace, or the priority.
   * @param {number} [arg3] - The priority of the handler used for sorting.
   * @throws {TypeError} When no function is supplied as the handler.
   */
  register(name: string, arg1: Callback | string, arg2?: Callback | string | number, arg3?: number): void {
    if (!name) {
      return;
    }

    /* on(name, func, namespace) and on(name, func, priority) both put the
     * handler first, so the trailing argument decides what it means. A
     * missing priority falls back to NORMAL_PRIORITY in EmitterEvent. */
    let namespace: string;
    let callback: Callback;
    let priority: number | undefined;
    let given: any;
    if (is.func(arg1)) {
      callback = arg1 as Callback;
      /* Only a string after the handler is a namespace, as in 3.1.0. */
      given = is.string(arg2) ? arg2 : DEFAULT_NAMESPACE;
      namespace = toNamespace(given);
      priority = is.number(arg2) ? arg2 : arg3;
    }
    else {
      ({ namespace, callback, given } = this.resolveHandler(name, arg1, arg2 as Callback));
      priority = arg3;
    }

    if (this.reachedMax(this._emitter_events, name, this._emitter_config.maxListeners)) {
      this._emitter_config.onWarning(`Max listeners reached for event ${name}`);
      return;
    }

    this._emitter_events.push(new EmitterEvent(name, namespace, callback, priority, given));
    this._emitter_events.sort((a, b) => b.priority - a.priority);
  }

  /**
   * Registers a one-time event handler.
   *
   * The namespace defaults to 'all', matching register(), so a one-time
   * handler can be removed by unregister() or offAll() like any other.
   * The handler is removed before it is called, so it can never fire twice.
   *
   * @param {string} name - The name of the event.
   * @param {string|Function} arg1 - The namespace, or the handler function if no namespace is provided.
   * @param {Function} [arg2] - The handler function, when a namespace was provided.
   * @throws {TypeError} When no function is supplied as the handler.
   */
  once(name: string, arg1: Callback | string, arg2?: Callback): void {
    if (!name) {
      return;
    }

    const resolved = this.resolveHandler(name, arg1, arg2);

    if (this.reachedMax(this._emitter_oneTime, name, this._emitter_config.maxOnceListeners)) {
      this._emitter_config.onWarning(`Max once listeners reached for event ${name}`);
      return;
    }

    this._emitter_oneTime.push(new EmitterEvent(name, resolved.namespace, resolved.callback, NORMAL_PRIORITY, resolved.given));
  }

  /**
   * Registers multiple event handlers based on keys of an object.
   *
   * @param {string} namespace - The event identifier.
   * @param {Object} obj - An object whose keys are event names and values are callbacks.
   * @throws {TypeError} When any value in the object is not a function.
   */
  onMany(namespace: string, obj: IMany): void {
    if (!obj) {
      return;
    }

    const keys = Object.keys(obj);

    /* The whole object is checked up front so that a bad entry cannot leave
     * a partial set of registrations behind. */
    for (let idx = 0, iMax = keys.length; idx < iMax; idx += 1) {
      assertHandler(keys[idx], obj[keys[idx]]);
    }

    keys.forEach((key: string) => {
      this.on(key, namespace, obj[key]);
    });
  }

  /**
   * Unregisters event handlers based on the name, the namespace and,
   * optionally, the handler.
   *
   * The namespace defaults to 'all'. Without a handler, every handler
   * registered under the given name and namespace is removed; with one, only
   * the registrations of that function are. One-time handlers are included
   * either way. Note that 'all' is the default namespace, not a wildcard:
   * handlers registered under an explicit namespace are only removed by
   * passing that namespace, or by offAll().
   *
   * The handler may come before or after the namespace, matching the forms
   * register() accepts. An undefined or null handler counts as none, so
   * off(name, ns, undefined) is off(name, ns) and off(name, undefined) is
   * off(name). Any other handler that is not a function removes nothing, and
   * the configured onWarning handler is called.
   *
   * During an emit, the regular handlers were collected when it started, so
   * removing one does not stop it being called by that emit; one-time
   * handlers are collected after the regular handlers run, so removing one
   * from a regular handler does stop it.
   *
   * @param {string} name - The name of the event, exactly as it was registered.
   * @param {...(string|Function)} args - The namespace, the handler, or both, in either order.
   */
  unregister(name: string, ...args: UnregisterArgs): void {
    if (!name) {
      return;
    }

    const arg1: Callback | string | undefined = args[0];
    const arg2: Callback | string | undefined = args[1];

    /* With the handler first, only a string after it is a namespace, as in
     * register(), so anything else there (such as a priority copied from the
     * on() call) leaves the default namespace. */
    let ns: string;
    let handler: Callback | undefined;
    if (is.func(arg1)) {
      handler = arg1 as Callback;
      ns = toNamespace(is.string(arg2) ? arg2 : undefined);
    }
    else {
      /* An undefined or null handler means none was given, so that overrides
       * and wrappers forwarding every parameter keep the 3.1.0 behaviour. Any
       * other value that is not a function is a mistake, and treating it as
       * "no handler" would remove every handler in the namespace, so remove
       * nothing and say so. */
      if (arg2 !== undefined && arg2 !== null && !is.func(arg2)) {
        this._emitter_config.onWarning(`The handler to remove from event ${name} is not a function, so nothing was removed`);
        return;
      }

      handler = arg2 as Callback | undefined;
      ns = toNamespace(arg1 as string);
    }

    this.removeWhere((ev) => ev.name === name && ev.namespace === ns && (!handler || ev.func === handler));
  }

  /**
   * Removes all event handlers with the given namespace, one-time handlers
   * included.
   *
   * Registering with "", undefined or null puts a handler in the default
   * 'all' namespace, but offAll() with one of those values removes only the
   * handlers registered with that same value, as 3.1.0 did when it stored
   * them as given. So onMany('', handlers) is still undone by offAll(''),
   * without removing the handlers other code registered with no namespace,
   * and offAll() with no argument never clears 'all'. offAll('all') clears
   * the whole default namespace, those registrations included.
   *
   * @param {string|null} [namespace] - The namespace to clear.
   */
  offAll(namespace?: string | null): void {
    if (namespace === "" || namespace === undefined || namespace === null) {
      this.removeWhere((ev) => ev._emitter_givenNamespace === namespace);
    }
    else {
      this.removeWhere((ev) => ev.namespace === namespace);
    }
  }

  /**
   * Triggers and removes the one-time handlers matching the given name.
   *
   * Matching handlers are detached from the queue before any of them is
   * called, so a handler is free to register or unregister one-time handlers
   * without disturbing the emit in progress.
   *
   * @param {string} name - The name of the event.
   * @param {*} [data] - The data to pass to the handlers.
   */
  triggerOneTime(name: string, data?: any): void {
    const matched: EmitterEvent[] = [];
    const remaining: EmitterEvent[] = [];

    for (let idx = 0, iMax = this._emitter_oneTime.length; idx < iMax; idx += 1) {
      const ev = this._emitter_oneTime[idx];
      if (ev.matches(name)) {
        matched.push(ev);
      }
      else {
        remaining.push(ev);
      }
    }

    if (!matched.length) {
      return;
    }

    this._emitter_oneTime = remaining;

    this.invokeAll(matched, name, data);
  }

  /**
   * Triggers all registered event handlers for the given event name.
   * Loops through all handlers registered for the event and calls them with the provided data.
   * Also calls any one-time handlers registered for the event before removing them.
   *
   * A handler that throws is reported to the configured onError handler and
   * does not prevent the remaining handlers from being called.
   *
   * @param {string} name - The name of the event.
   * @param {*} [data] - The data to pass to the handlers.
   */
  trigger(name: string, data?: any): void {
    this.invokeAll(this.getEvents(name), name, data);

    this.triggerOneTime(name, data);
  }

  /**
   * Triggers all registered event handlers for the given event name by calling this.trigger.
   *
   * @param {*} data The data to pass to the event handlers
   * @param {string} name The name of the event
   */
  propagate(data: any, name: string): void {
    this.trigger(name, data);
  }

  /**
   * Checks if the given event name and namespace are registered, one-time
   * handlers included.
   *
   * @param {string} name - The event name
   * @param {string} [namespace='all'] - The event namespace.
   * @returns {boolean} True if an event with the given name and namespace is registered.
   */
  isRegistered(name: string, namespace?: string): boolean {
    const ns = toNamespace(namespace);
    const registered = (ev: EmitterEvent) => ev.namespace === ns && ev.name === name;

    return this._emitter_events.some(registered) || this._emitter_oneTime.some(registered);
  }
}

export default Emitter;
