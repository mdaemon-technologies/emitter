import { createRequire } from 'node:module';
/* describe, test, expect and vi are Vitest globals; vite.config.ts says why
 * they are not imported. */
import type { MockInstance } from 'vitest';
import Emitter from './emitter';
import type DistEmitter from '../dist/emitter';
import type { UnregisterArgs } from '../dist/emitter';

/* Loads the built CommonJS bundle through Node's own require, the way a
 * CommonJS consumer gets it, rather than through Vitest's module transform. */
const nodeRequire = createRequire(import.meta.url);

describe('Emitter', () => {
  let emitter: Emitter;

  beforeEach(() => {
    emitter = new Emitter();
  });

  test('should register an event with a name and namespace', () => {
    const callback = vi.fn();
    emitter.on('test.namespace', callback);
    expect(emitter.isRegistered('test.namespace')).toBe(true);
  });

  test('should unregister an event', () => {
    const callback = vi.fn();
    emitter.on('test.namespace', callback);
    emitter.off('test.namespace');
    expect(emitter.isRegistered('test.namespace')).toBe(false);
  });

  test('should unregister all events for a given name and namespace', () => {
    const callback1 = vi.fn();
    const callback2 = vi.fn();
    emitter.on('test.namespace', callback1);
    emitter.on('test.namespace', callback2);
    emitter.off('test.namespace');
    expect(emitter.isRegistered('test.namespace')).toBe(false);
  });

  test('should not throw error when unregistering non-existent event', () => {
    expect(() => emitter.off('non.existent')).not.toThrow();
  });

  test('should register multiple events with different namespaces', () => {
    const callback1 = vi.fn();
    const callback2 = vi.fn();
    emitter.on('test.namespace1', callback1);
    emitter.on('test.namespace2', callback2);
    expect(emitter.isRegistered('test.namespace1')).toBe(true);
    expect(emitter.isRegistered('test.namespace2')).toBe(true);
  });

  test('should register under a namespace given after the handler', () => {
    const callback = vi.fn();
    emitter.on('evt', callback, 'ns');

    expect(emitter.isRegistered('evt', 'ns')).toBe(true);
    expect(emitter.isRegistered('evt')).toBe(false);
    expect(emitter.getEvents('evt')[0].priority).toBe(Emitter.NORMAL_PRIORITY);

    emitter.trigger('evt', 1);
    expect(callback).toHaveBeenCalledWith(1, 'evt');
  });

  test('should order handlers by a priority given after the handler', () => {
    const calls: string[] = [];
    emitter.on('evt', () => calls.push('low'), Emitter.LOW_PRIORITY);
    emitter.on('evt', () => calls.push('high'), Emitter.HIGH_PRIORITY);

    expect(emitter.isRegistered('evt')).toBe(true);

    emitter.trigger('evt', null);
    expect(calls).toEqual(['high', 'low']);
  });

  test('should register each onMany handler under the namespace', () => {
    const first = vi.fn();
    const second = vi.fn();
    emitter.onMany('ns', { first: first, second: second });

    expect(emitter.isRegistered('first', 'ns')).toBe(true);
    expect(emitter.isRegistered('second', 'ns')).toBe(true);

    emitter.trigger('first', 1);
    emitter.trigger('second', 2);
    expect(first).toHaveBeenCalledWith(1, 'first');
    expect(second).toHaveBeenCalledWith(2, 'second');
  });
});

describe('Emitter regressions', () => {
  let warnSpy: MockInstance<typeof console.warn>;

  beforeEach(() => {
    warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => { });
  });

  afterEach(() => {
    warnSpy.mockRestore();
  });

  describe('one-time handlers are detached before they are called', () => {
    test('a handler that unregisters the event does not crash the emit', () => {
      const emitter = new Emitter();
      const order: string[] = [];

      emitter.once('evt', () => { order.push('first'); });
      emitter.once('evt', () => { order.push('second'); emitter.unregister('evt'); });
      emitter.once('evt', () => { order.push('third'); });

      expect(() => emitter.trigger('evt', null)).not.toThrow();
      expect(order).toEqual(['first', 'second', 'third']);
      expect(emitter.isRegistered('evt')).toBe(false);
    });

    test('a handler that registers a new one-time handler does not re-enter this emit', () => {
      const emitter = new Emitter();
      const calls: string[] = [];

      emitter.once('evt', () => {
        calls.push('outer');
        emitter.once('evt', () => { calls.push('inner'); });
      });

      emitter.trigger('evt', null);
      expect(calls).toEqual(['outer']);

      emitter.trigger('evt', null);
      expect(calls).toEqual(['outer', 'inner']);
    });

    test('one-time handlers fire in registration order and only once', () => {
      const emitter = new Emitter();
      const calls: string[] = [];

      emitter.once('evt', () => calls.push('a'));
      emitter.once('evt', () => calls.push('b'));

      emitter.trigger('evt', null);
      emitter.trigger('evt', null);

      expect(calls).toEqual(['a', 'b']);
    });
  });

  describe('wildcard names treat everything but * and ? literally', () => {
    test('regex metacharacters in a wildcard name do not throw', () => {
      const emitter = new Emitter();
      emitter.on('a(b*', () => { });
      emitter.once('price[usd]*', () => { });

      expect(() => emitter.trigger('unrelated', null)).not.toThrow();
    });

    test('metacharacters are matched literally', () => {
      const emitter = new Emitter();
      const hits: string[] = [];
      emitter.on('price(usd)*', () => hits.push('on'));

      emitter.trigger('price(usd)-changed', null);
      expect(hits).toEqual(['on']);

      emitter.trigger('priceXusdY-changed', null);
      expect(hits).toEqual(['on']);
    });
  });

  describe('maxOnceListeners is honoured independently of maxListeners', () => {
    test('a large maxOnceListeners is not capped by a small maxListeners', () => {
      const emitter = new Emitter({ maxListeners: 2, maxOnceListeners: 10 });
      const calls: number[] = [];

      for (let i = 0; i < 5; i += 1) {
        emitter.once('evt', () => calls.push(i));
      }

      emitter.trigger('evt', null);
      expect(calls).toEqual([0, 1, 2, 3, 4]);
      expect(warnSpy).not.toHaveBeenCalled();
    });

    test('maxOnceListeners caps one-time handlers', () => {
      const emitter = new Emitter({ maxListeners: 10, maxOnceListeners: 2 });
      const calls: number[] = [];

      for (let i = 0; i < 5; i += 1) {
        emitter.once('evt', () => calls.push(i));
      }

      emitter.trigger('evt', null);
      expect(calls).toEqual([0, 1]);
      expect(warnSpy).toHaveBeenCalled();
    });
  });

  describe('the class can be extended and its methods stay detachable', () => {
    test('a subclass override is invoked, including through an alias', () => {
      const seen: string[] = [];

      class Messages extends Emitter {
        trigger(name: string, data?: any): void {
          seen.push('override');
          super.trigger(name, data);
        }
      }

      const messages = new Messages();
      messages.on('evt', () => seen.push('handler'));

      messages.trigger('evt', null);
      expect(seen).toEqual(['override', 'handler']);

      messages.emit('evt', null);
      expect(seen).toEqual(['override', 'handler', 'override', 'handler']);
    });

    test('aliases remain the same function reference', () => {
      const emitter = new Emitter();
      expect(emitter.on).toBe(emitter.register);
      expect(emitter.subscribe).toBe(emitter.register);
      expect(emitter.off).toBe(emitter.unregister);
      expect(emitter.unsubscribe).toBe(emitter.unregister);
      expect(emitter.emit).toBe(emitter.trigger);
      expect(emitter.publish).toBe(emitter.trigger);
    });

    test('propagate works when passed detached to another emitter', () => {
      const source = new Emitter();
      const target = new Emitter();
      const received: any[] = [];

      target.on('evt', (data: any) => received.push(data));
      source.on('evt', target.propagate);

      source.trigger('evt', 'payload');
      expect(received).toEqual(['payload']);
    });

    test('Object.assign composition still produces a working emitter', () => {
      const composed: any = {};
      Object.assign(composed, new Emitter());

      const received: any[] = [];
      composed.on('evt', (data: any) => received.push(data));
      composed.trigger('evt', 'payload');

      expect(received).toEqual(['payload']);
    });
  });

  describe('registering twice keeps both handlers', () => {
    test('two handlers on the default namespace both fire', () => {
      const emitter = new Emitter();
      const calls: string[] = [];

      emitter.on('evt', () => calls.push('first'));
      emitter.on('evt', () => calls.push('second'));

      emitter.trigger('evt', null);
      expect(calls).toEqual(['first', 'second']);
    });

    test('two handlers on the same explicit namespace both fire and both unregister', () => {
      const emitter = new Emitter();
      const calls: string[] = [];

      emitter.on('evt', 'ns', () => calls.push('first'));
      emitter.on('evt', 'ns', () => calls.push('second'));

      emitter.trigger('evt', null);
      expect(calls).toEqual(['first', 'second']);

      emitter.off('evt', 'ns');
      emitter.trigger('evt', null);
      expect(calls).toEqual(['first', 'second']);
      expect(emitter.isRegistered('evt', 'ns')).toBe(false);
    });

    test('priority ordering is preserved across duplicate registrations', () => {
      const emitter = new Emitter();
      const calls: string[] = [];

      emitter.on('evt', 'a', () => calls.push('low'), Emitter.LOW_PRIORITY);
      emitter.on('evt', 'b', () => calls.push('high'), Emitter.HIGH_PRIORITY);
      emitter.on('evt', 'c', () => calls.push('normal'));
      emitter.on('evt', 'd', () => calls.push('high2'), Emitter.HIGH_PRIORITY);

      emitter.trigger('evt', null);
      expect(calls).toEqual(['high', 'high2', 'normal', 'low']);
    });
  });

  describe('wildcards behave the same on both trigger paths', () => {
    test('"?" matches exactly one character for on() and once()', () => {
      const emitter = new Emitter();
      const hits: string[] = [];

      emitter.on('te?t', () => hits.push('on'));
      emitter.once('te?t', () => hits.push('once'));

      emitter.trigger('test', null);
      expect(hits.sort()).toEqual(['on', 'once']);
    });

    test('"?" does not match an empty character for either path', () => {
      const emitter = new Emitter();
      const hits: string[] = [];

      emitter.on('te?t', () => hits.push('on'));
      emitter.once('te?t', () => hits.push('once'));

      emitter.trigger('tet', null);
      expect(hits).toEqual([]);
    });

    test('"*" matches a run of characters for both paths', () => {
      const emitter = new Emitter();
      const hits: string[] = [];

      emitter.on('user.*', () => hits.push('on'));
      emitter.once('user.*', () => hits.push('once'));

      emitter.trigger('user.created', null);
      expect(hits.sort()).toEqual(['on', 'once']);
    });
  });

  describe('wildcard matches are anchored', () => {
    test('a leading wildcard does not match a longer prefix', () => {
      const emitter = new Emitter();
      const hits: string[] = [];

      emitter.on('user.*', () => hits.push('on'));
      emitter.once('user.*', () => hits.push('once'));

      emitter.trigger('superuser.created', null);
      expect(hits).toEqual([]);
    });

    test('a dot is matched literally', () => {
      const emitter = new Emitter();
      const hits: string[] = [];

      emitter.on('test.*', () => hits.push('on'));

      emitter.trigger('testXfoo', null);
      expect(hits).toEqual([]);

      emitter.trigger('test.foo', null);
      expect(hits).toEqual(['on']);
    });

    test('a trailing wildcard does not match a longer suffix', () => {
      const emitter = new Emitter();
      const hits: string[] = [];

      emitter.on('*.created', () => hits.push('on'));

      emitter.trigger('user.created.late', null);
      expect(hits).toEqual([]);

      emitter.trigger('user.created', null);
      expect(hits).toEqual(['on']);
    });
  });

  describe('wildcard matching does not backtrack catastrophically', () => {
    /* A regular expression built from "*a*a*a*a*b" takes minutes to reject a
     * few thousand characters, so a regression hangs this test. */
    test('a many-star pattern rejects a long name', () => {
      const emitter = new Emitter();
      const hits: string[] = [];

      emitter.on('*a*a*a*a*b', () => hits.push('on'));
      emitter.once('*a*a*a*a*b', () => hits.push('once'));

      emitter.trigger('a'.repeat(20000), null);
      expect(hits).toEqual([]);

      emitter.trigger('a'.repeat(20000) + 'b', null);
      expect(hits).toEqual(['on', 'once']);
    });
  });

  describe('wildcards match every character', () => {
    test('"*" and "?" match line breaks', () => {
      const emitter = new Emitter();
      const hits: string[] = [];

      emitter.on('user.*', () => hits.push('star'));
      emitter.on('a?b', () => hits.push('question'));

      emitter.trigger('user.a\nb', null);
      emitter.trigger('a\nb', null);
      expect(hits).toEqual(['star', 'question']);
    });

    test('a wildcard also matches a literal "*" or "?" in the emitted name', () => {
      const emitter = new Emitter();
      const hits: string[] = [];

      emitter.on('*', () => hits.push('star'));
      emitter.on('a?c', () => hits.push('question'));

      emitter.trigger('*x', null);
      emitter.trigger('a?c', null);
      expect(hits).toEqual(['star', 'star', 'question']);
    });
  });

  describe('a trailing star may match nothing', () => {
    test('a name may end where the trailing stars begin', () => {
      const emitter = new Emitter();
      const hits: string[] = [];

      emitter.on('user.*', () => hits.push('on'));
      emitter.once('a**', () => hits.push('once'));

      emitter.trigger('user.', null);
      emitter.trigger('a', null);
      expect(hits).toEqual(['on', 'once']);
    });

    test('"?" always needs a character', () => {
      const emitter = new Emitter();
      const hits: string[] = [];

      emitter.on('a?', () => hits.push('question'));
      emitter.on('a?*', () => hits.push('question-star'));

      emitter.trigger('a', null);
      expect(hits).toEqual([]);
    });
  });

  describe('an empty event name is ignored', () => {
    test('on and once register nothing under an empty name', () => {
      const emitter = new Emitter();
      const handler = vi.fn();

      emitter.on('', handler);
      emitter.once('', handler);
      expect(emitter.isRegistered('')).toBe(false);

      emitter.trigger('', null);
      expect(handler).not.toHaveBeenCalled();
    });

    /* No handler can be registered under an empty name, so this documents the
     * behaviour rather than guarding unregister's early return on its own. */
    test('unregister with an empty name removes nothing', () => {
      const emitter = new Emitter();
      emitter.on('evt', () => { });

      emitter.unregister('');
      expect(emitter.isRegistered('evt')).toBe(true);
    });

    test('onMany without an object does nothing', () => {
      const emitter = new Emitter();

      expect(() => emitter.onMany('ns', null as any)).not.toThrow();
      expect(() => emitter.onMany('ns', undefined as any)).not.toThrow();
    });
  });

  describe('an empty namespace means the default namespace', () => {
    test('unregister and isRegistered treat "" and undefined as "all"', () => {
      const emitter = new Emitter();

      emitter.on('evt', () => { });
      emitter.once('other', () => { });
      expect(emitter.isRegistered('evt', '')).toBe(true);
      expect(emitter.isRegistered('other', '')).toBe(true);

      emitter.unregister('evt', '');
      emitter.unregister('other', undefined);
      expect(emitter.isRegistered('evt')).toBe(false);
      expect(emitter.isRegistered('other')).toBe(false);
    });
  });

  /* A handler registered under "" was stored under "", while unregister and
   * isRegistered read "" as "all", so only offAll("") could ever find it.
   * Throwing instead broke 3.1.0 code that registers with a namespace that
   * may be "", so "" now means "all" at registration too. */
  describe('an empty namespace at registration means the default namespace', () => {
    test('every registration form stores the handler under "all"', () => {
      const emitter = new Emitter();
      const handler = () => { };

      emitter.on('a', '', handler);
      emitter.on('b', handler, '');
      emitter.register('c', '', handler, Emitter.HIGH_PRIORITY);
      emitter.subscribe('d', '', handler);
      emitter.once('e', '', handler);
      emitter.onMany('', { f: handler });

      /* getEvents lists regular handlers only, so the one-time handler is
       * checked with isRegistered against the explicit "all". */
      const namespaces = ['a', 'b', 'c', 'd', 'f'].map((name) => emitter.getEvents(name).map((ev) => ev.namespace));
      expect(namespaces).toEqual([['all'], ['all'], ['all'], ['all'], ['all']]);
      expect(emitter.isRegistered('e', 'all')).toBe(true);
      expect(emitter.getEvents('c')[0].priority).toBe(Emitter.HIGH_PRIORITY);
    });

    test('isRegistered, off and offAll find handlers registered under ""', () => {
      const emitter = new Emitter();
      const calls: string[] = [];
      const handler = () => calls.push('handler');

      emitter.on('a', '', handler);
      emitter.once('b', '', handler);
      emitter.onMany('', { c: handler, d: handler });

      expect(['a', 'b', 'c', 'd'].map((name) => emitter.isRegistered(name))).toEqual([true, true, true, true]);
      expect(emitter.isRegistered('a', '')).toBe(true);

      emitter.off('a', handler);
      emitter.off('b', '');
      emitter.trigger('a', null);
      emitter.trigger('b', null);
      expect(calls).toEqual([]);

      /* 3.1.0 code that paired onMany("", ...) with offAll("") keeps working. */
      emitter.offAll('');
      emitter.trigger('c', null);
      emitter.trigger('d', null);
      expect(calls).toEqual([]);
    });

    /* 3.1.0 stored "", undefined and null as given, so offAll with the same
     * value removed exactly those handlers. They now live in "all", where off
     * and isRegistered find them, and offAll with that value still removes
     * only them: not the handlers registered with no namespace, and not each
     * other's. */
    describe('offAll("" | undefined | null) removes only what was registered with that value', () => {
      /**
       * Registers one handler per form under each kind of default namespace,
       * each pushing its own label when the event fires.
       * @param {Emitter} emitter - the emitter to register on
       * @param {string[]} calls - where the handlers record that they ran
       */
      const registerEveryForm = (emitter: Emitter, calls: string[]) => {
        const as = (label: string) => () => calls.push(label);
        const loose = emitter as any;

        emitter.on('evt', as('omitted'));
        emitter.on('evt', 'all', as('all'));
        loose.on('evt', as('omitted-after'), undefined);
        emitter.on('evt', '', as('empty-first'));
        emitter.on('evt', as('empty-after'), '');
        emitter.once('evt', '', as('empty-once'));
        emitter.onMany('', { evt: as('empty-many') });
        loose.on('evt', undefined, as('undefined-first'));
        loose.once('evt', undefined, as('undefined-once'));
        loose.onMany(undefined, { evt: as('undefined-many') });
        loose.on('evt', null, as('null-first'));
        loose.onMany(null, { evt: as('null-many') });
      };

      const everyLabel = ['omitted', 'all', 'omitted-after', 'empty-first', 'empty-after', 'undefined-first',
        'undefined-many', 'null-first', 'null-many', 'empty-many', 'empty-once', 'undefined-once'];

      /**
       * Emits once and returns the sorted labels of the handlers that ran.
       * @param {Emitter} emitter - the emitter to emit on
       * @param {string[]} calls - where the handlers record that they ran
       * @returns {string[]} the labels, sorted
       */
      const firedOn = (emitter: Emitter, calls: string[]) => {
        calls.length = 0;
        emitter.trigger('evt', null);
        return [...calls].sort();
      };

      test.each([
        ['""', '', ['empty-first', 'empty-after', 'empty-once', 'empty-many']],
        ['undefined', undefined, ['undefined-first', 'undefined-once', 'undefined-many']],
        ['null', null, ['null-first', 'null-many']]
      ])('offAll(%s) removes only those handlers', (_label, namespace, removed) => {
        const emitter = new Emitter();
        const calls: string[] = [];
        registerEveryForm(emitter, calls);

        emitter.offAll(namespace);

        expect(firedOn(emitter, calls)).toEqual(everyLabel.filter((label) => removed.indexOf(label) === -1).sort());
      });

      test('offAll() with no namespace is offAll(undefined), as in 3.1.0, and never clears "all"', () => {
        const emitter = new Emitter();
        const calls: string[] = [];
        registerEveryForm(emitter, calls);

        emitter.offAll();

        const remaining = firedOn(emitter, calls);
        expect(remaining).toContain('omitted');
        expect(remaining).toContain('all');
        expect(remaining).not.toContain('undefined-first');

        /* The published typings accept the documented forms too; the type
         * check fails on this line if they do not. */
        const published = emitter as unknown as DistEmitter;
        published.offAll();
        published.offAll(null);
        expect(firedOn(emitter, calls)).not.toContain('null-first');
      });

      /* getEvents hands out the stored entries, so the bookkeeping offAll
       * needs must not show up as one of their fields. */
      test('getEvents entries do not expose the namespace as given', () => {
        const emitter = new Emitter();
        emitter.on('evt', '', () => { });

        const entry = emitter.getEvents('evt')[0];
        expect(Object.keys(entry).sort()).toEqual(['func', 'isWildcard', 'name', 'namespace', 'priority']);
        expect(JSON.stringify(entry)).not.toContain('given');
      });

      test('offAll("all") clears the whole default namespace, those registrations included', () => {
        const emitter = new Emitter();
        const calls: string[] = [];
        registerEveryForm(emitter, calls);
        emitter.on('evt', 'other', () => calls.push('other'));

        emitter.offAll('all');

        expect(firedOn(emitter, calls)).toEqual(['other']);
      });
    });

    /* Like "", an undefined or null namespace was stored as given while
     * unregister and isRegistered read it as "all", so it could not be found. */
    test('an undefined or null namespace at registration means the default namespace', () => {
      const emitter = new Emitter();
      const calls: string[] = [];
      const handler = () => calls.push('handler');

      (emitter as any).on('a', undefined, handler);
      (emitter as any).on('b', null, handler);
      (emitter as any).once('c', undefined, handler);
      (emitter as any).onMany(undefined, { d: handler });

      expect(['a', 'b', 'c', 'd'].map((name) => emitter.isRegistered(name))).toEqual([true, true, true, true]);

      emitter.off('a', handler);
      emitter.off('b', undefined, handler);
      emitter.off('c', handler);
      emitter.off('d');

      ['a', 'b', 'c', 'd'].forEach((name) => emitter.trigger(name, null));
      expect(calls).toEqual([]);
    });

    test('other namespaces that are not strings are stored as given', () => {
      const emitter = new Emitter();

      (emitter as any).on('x', 0, () => { });
      expect(emitter.getEvents('x')[0].namespace).toBe(0);

      (emitter as any).offAll(0);
      expect(emitter.getEvents('x')).toEqual([]);
    });

    /* Lookup used to read every falsy namespace as "all", so a handler stored
     * under 0 was reported and removed as if it were in "all". */
    test('unregister and isRegistered match other falsy namespaces exactly', () => {
      const emitter = new Emitter();
      const calls: string[] = [];

      (emitter as any).on('x', 0, () => calls.push('zero'));
      emitter.on('x', () => calls.push('all'));

      (emitter as any).off('x', 0);

      emitter.trigger('x', null);
      expect(calls).toEqual(['all']);

      /* 'y' lives only in "all", so asking about namespace 0 must say no;
       * reading 0 as "all" used to say yes. */
      emitter.on('y', () => { });
      expect((emitter as any).isRegistered('y', 0)).toBe(false);
      expect(emitter.isRegistered('y')).toBe(true);
    });

    test('onMany accepts an empty namespace with no handlers', () => {
      const emitter = new Emitter();

      expect(() => emitter.onMany('', {})).not.toThrow();
    });
  });

  /* The published typings, not the source, are what a subclass compiles
   * against. Overloads that put a handler second made an override with the
   * 3.1.0 signature fail with TS2416, so this type-checks one against
   * dist/emitter.d.ts and runs it against the built bundle. Vitest does not
   * type-check, so the compile half is enforced by the `tsc --noEmit` that
   * `npm test` runs first. */
  describe('the published typings accept a 3.1.0-style unregister override', () => {
    test('a subclass overriding unregister(name, namespace?) compiles and works', () => {
      const BuiltEmitter = nodeRequire('../dist/emitter.cjs') as typeof DistEmitter;
      const removed: string[] = [];

      class Bus extends BuiltEmitter {
        unregister(name: string, namespace?: string): void {
          removed.push(name);
          super.unregister(name, namespace);
        }
      }

      const bus = new Bus();
      bus.on('evt', 'ns', () => { });
      bus.unregister('evt', 'ns');

      expect(removed).toEqual(['evt']);
      expect(bus.isRegistered('evt', 'ns')).toBe(false);
    });

    test('the override the docs recommend compiles and keeps removal by handler', () => {
      const BuiltEmitter = nodeRequire('../dist/emitter.cjs') as typeof DistEmitter;

      class Bus extends BuiltEmitter {
        unregister(name: string, ...args: UnregisterArgs): void {
          super.unregister(name, ...args);
        }
      }

      const bus = new Bus();
      const calls: string[] = [];
      const first = () => calls.push('first');
      const second = () => calls.push('second');

      bus.on('evt', 'ns', first);
      bus.on('evt', 'ns', second);
      bus.off('evt', 'ns', first);
      bus.trigger('evt', null);

      expect(calls).toEqual(['second']);
    });
  });

  describe('config falls back to defaults', () => {
    test('an omitted config uses the defaults', () => {
      const config = new Emitter().config;
      expect(config.maxListeners).toBe(50);
      expect(config.maxOnceListeners).toBe(50);
    });

    test('a partial config keeps the supplied value and defaults the rest', () => {
      const emitter = new Emitter({ maxListeners: 7 });
      expect(emitter.config.maxListeners).toBe(7);
      expect(emitter.config.maxOnceListeners).toBe(50);
    });

    test('an empty config object uses the defaults', () => {
      const config = new Emitter({}).config;
      expect(config.maxListeners).toBe(50);
      expect(config.maxOnceListeners).toBe(50);
    });

    test('a non-numeric limit falls back to the default', () => {
      const emitter = new Emitter({ maxListeners: 'lots' as any });
      expect(emitter.config.maxListeners).toBe(50);
    });

    test('a partial config still enforces the defaulted limit', () => {
      const emitter = new Emitter({ maxListeners: 1 });
      const calls: number[] = [];

      for (let i = 0; i < 60; i += 1) {
        emitter.once('evt', () => calls.push(i));
      }

      emitter.trigger('evt', null);
      expect(calls.length).toBe(50);
    });
  });

  describe('config is immutable once set', () => {
    test('the config object is frozen and keeps its values', () => {
      const emitter = new Emitter({ maxListeners: 5 });

      expect(Object.isFrozen(emitter.config)).toBe(true);

      try {
        (emitter.config as any).maxListeners = 1;
      }
      catch {
        /* Strict mode throws rather than ignoring the write. */
      }

      expect(emitter.config.maxListeners).toBe(5);
    });

    test('the limit is still enforced after an attempted mutation', () => {
      const warnings: string[] = [];
      const emitter = new Emitter({ maxListeners: 1, onWarning: (m) => warnings.push(m) });

      try {
        (emitter.config as any).maxListeners = 99;
      }
      catch {
        /* Strict mode throws rather than ignoring the write. */
      }

      emitter.on('evt', 'a', () => { });
      emitter.on('evt', 'b', () => { });

      expect(warnings).toHaveLength(1);
    });
  });

  describe('limits are reported through the onWarning handler', () => {
    test('a rejected listener is reported to onWarning, not console', () => {
      const warnings: string[] = [];
      const emitter = new Emitter({ maxListeners: 1, onWarning: (m) => warnings.push(m) });

      emitter.on('evt', 'a', () => { });
      emitter.on('evt', 'b', () => { });

      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('evt');
      expect(warnSpy).not.toHaveBeenCalled();
    });

    test('a rejected one-time listener is reported to onWarning', () => {
      const warnings: string[] = [];
      const emitter = new Emitter({ maxOnceListeners: 1, onWarning: (m) => warnings.push(m) });

      emitter.once('evt', () => { });
      emitter.once('evt', () => { });

      expect(warnings).toHaveLength(1);
      expect(warnings[0]).toContain('evt');
    });

    test('warnings fall back to console.warn', () => {
      const emitter = new Emitter({ maxListeners: 1 });

      emitter.on('evt', 'a', () => { });
      emitter.on('evt', 'b', () => { });

      expect(warnSpy).toHaveBeenCalled();
    });
  });

  describe('handlers are validated at registration', () => {
    test('a missing handler throws where the caller can see it', () => {
      const emitter = new Emitter();

      expect(() => (emitter as any).on('evt', 'ns')).toThrow(TypeError);
      expect(() => (emitter as any).once('evt')).toThrow(TypeError);
    });

    test('a non-function handler throws', () => {
      const emitter = new Emitter();

      expect(() => (emitter as any).on('evt', 'ns', 'not-a-function')).toThrow(TypeError);
      expect(() => (emitter as any).once('evt', 'ns', 42)).toThrow(TypeError);
    });

    test('a rejected registration leaves nothing behind', () => {
      const emitter = new Emitter();

      expect(() => (emitter as any).on('evt', 'ns')).toThrow();

      expect(emitter.isRegistered('evt', 'ns')).toBe(false);
      expect(() => emitter.trigger('evt', null)).not.toThrow();
    });

    test('onMany rejects an object holding a non-function', () => {
      const emitter = new Emitter();

      expect(() => emitter.onMany('ns', { good: () => { }, bad: 'nope' as any })).toThrow(TypeError);
    });

    test('a rejected onMany registers nothing at all', () => {
      const emitter = new Emitter();

      expect(() => emitter.onMany('ns', { good: () => { }, bad: 'nope' as any })).toThrow();

      expect(emitter.isRegistered('good', 'ns')).toBe(false);
      expect(emitter.isRegistered('bad', 'ns')).toBe(false);
    });
  });

  describe('one-time handlers take part in the namespace system', () => {
    test('once accepts a namespace', () => {
      const emitter = new Emitter();
      const calls: string[] = [];

      emitter.once('evt', 'ns', () => calls.push('once'));

      expect(emitter.isRegistered('evt', 'ns')).toBe(true);
      expect(emitter.isRegistered('evt', 'other')).toBe(false);

      emitter.trigger('evt', null);
      expect(calls).toEqual(['once']);
    });

    test('offAll removes namespaced one-time handlers', () => {
      const emitter = new Emitter();
      const calls: string[] = [];

      emitter.once('evt', 'ns', () => calls.push('once'));
      emitter.offAll('ns');

      expect(emitter.isRegistered('evt', 'ns')).toBe(false);

      emitter.trigger('evt', null);
      expect(calls).toEqual([]);
    });

    test('unregister removes a namespaced one-time handler', () => {
      const emitter = new Emitter();
      const calls: string[] = [];

      emitter.once('evt', 'ns', () => calls.push('once'));
      emitter.unregister('evt', 'ns');

      emitter.trigger('evt', null);
      expect(calls).toEqual([]);
    });

    test('isRegistered does not report a one-time handler under an unrelated namespace', () => {
      const emitter = new Emitter();

      emitter.once('evt', () => { });

      expect(emitter.isRegistered('evt')).toBe(true);
      expect(emitter.isRegistered('evt', 'unrelated')).toBe(false);
    });
  });

  describe('a throwing handler is isolated from the others', () => {
    test('later handlers still run and the emit does not throw', () => {
      const calls: string[] = [];
      const errors: string[] = [];
      const emitter = new Emitter({ onError: (error, name) => errors.push(`${name}:${error.message}`) });

      emitter.on('evt', 'a', () => { throw new Error('boom'); }, Emitter.HIGH_PRIORITY);
      emitter.on('evt', 'b', () => calls.push('b'));
      emitter.on('evt', 'c', () => calls.push('c'));

      expect(() => emitter.trigger('evt', null)).not.toThrow();
      expect(calls).toEqual(['b', 'c']);
      expect(errors).toEqual(['evt:boom']);
    });

    test('a throwing one-time handler does not stop the others', () => {
      const calls: string[] = [];
      const errors: string[] = [];
      const emitter = new Emitter({ onError: (error, name) => errors.push(`${name}:${error.message}`) });

      emitter.once('evt', () => { throw new Error('boom'); });
      emitter.once('evt', () => calls.push('second'));

      expect(() => emitter.trigger('evt', null)).not.toThrow();
      expect(calls).toEqual(['second']);
      expect(errors).toEqual(['evt:boom']);
      expect(emitter.isRegistered('evt')).toBe(false);
    });

    test('a throwing regular handler does not stop the one-time handlers', () => {
      const calls: string[] = [];
      const emitter = new Emitter({ onError: () => { } });

      emitter.on('evt', 'a', () => { throw new Error('boom'); });
      emitter.once('evt', () => calls.push('once'));

      emitter.trigger('evt', null);
      expect(calls).toEqual(['once']);
    });

    test('errors fall back to console.error', () => {
      const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => { });
      const emitter = new Emitter();

      emitter.on('evt', 'a', () => { throw new Error('boom'); });
      expect(() => emitter.trigger('evt', null)).not.toThrow();
      expect(errorSpy).toHaveBeenCalled();

      errorSpy.mockRestore();
    });
  });
});

describe('Emitter unregister by handler', () => {
  let emitter: Emitter;

  beforeEach(() => {
    emitter = new Emitter();
  });

  test('off(name, handler) removes only that handler', () => {
    const calls: string[] = [];
    const first = () => calls.push('first');
    const second = () => calls.push('second');

    emitter.on('evt', first);
    emitter.on('evt', second);
    emitter.off('evt', first);

    emitter.trigger('evt', null);
    expect(calls).toEqual(['second']);
    expect(emitter.isRegistered('evt')).toBe(true);
  });

  test('off(name, namespace, handler) removes only that handler from the namespace', () => {
    const calls: string[] = [];
    const first = () => calls.push('first');
    const second = () => calls.push('second');

    emitter.on('evt', 'ns', first);
    emitter.on('evt', 'ns', second);
    emitter.off('evt', 'ns', first);

    emitter.trigger('evt', null);
    expect(calls).toEqual(['second']);
  });

  test('off(name, handler, namespace) matches the register(name, handler, namespace) form', () => {
    const calls: string[] = [];
    const first = () => calls.push('first');
    const second = () => calls.push('second');

    emitter.on('evt', first, 'ns');
    emitter.on('evt', second, 'ns');
    emitter.off('evt', first, 'ns');

    emitter.trigger('evt', null);
    expect(calls).toEqual(['second']);
  });

  test('off(name, handler) uses the default namespace, which is not a wildcard', () => {
    const calls: string[] = [];
    const handler = () => calls.push('ns');

    emitter.on('evt', 'ns', handler);
    emitter.off('evt', handler);

    emitter.trigger('evt', null);
    expect(calls).toEqual(['ns']);
  });

  test('a namespace only removes the handler registered under it', () => {
    const calls: string[] = [];
    const handler = (data: any, name: string) => calls.push(name);

    emitter.on('evt', handler);
    emitter.on('evt', 'ns', handler);
    emitter.off('evt', 'ns', handler);

    expect(emitter.isRegistered('evt')).toBe(true);
    expect(emitter.isRegistered('evt', 'ns')).toBe(false);

    emitter.trigger('evt', null);
    expect(calls).toEqual(['evt']);
  });

  test('off(name, handler, priority) mirrors on(name, handler, priority) and uses the default namespace', () => {
    const calls: string[] = [];
    const handler = () => calls.push('handler');

    emitter.on('evt', handler, Emitter.HIGH_PRIORITY);
    (emitter as any).off('evt', handler, Emitter.HIGH_PRIORITY);

    emitter.trigger('evt', null);
    expect(calls).toEqual([]);
    expect(emitter.isRegistered('evt')).toBe(false);
  });

  test('every registration of the handler under that name and namespace is removed', () => {
    const calls: string[] = [];
    const handler = () => calls.push('handler');

    emitter.on('evt', handler);
    emitter.on('evt', handler, Emitter.HIGH_PRIORITY);
    emitter.off('evt', handler);

    emitter.trigger('evt', null);
    expect(calls).toEqual([]);
    expect(emitter.isRegistered('evt')).toBe(false);
  });

  test('a one-time handler can be removed by handler before it fires', () => {
    const calls: string[] = [];
    const cancelled = () => calls.push('cancelled');
    const kept = () => calls.push('kept');

    emitter.once('evt', 'ns', cancelled);
    emitter.once('evt', 'ns', kept);
    emitter.off('evt', 'ns', cancelled);

    emitter.trigger('evt', null);
    expect(calls).toEqual(['kept']);
  });

  test('the same handler under another event name stays registered', () => {
    const handler = () => { };

    emitter.on('evt', handler);
    emitter.on('other', handler);
    emitter.off('evt', handler);

    expect(emitter.isRegistered('evt')).toBe(false);
    expect(emitter.isRegistered('other')).toBe(true);
  });

  test('a wildcard registration is removed by its registered name, not by a name it matches', () => {
    const handler = () => { };

    emitter.on('user.*', handler);
    emitter.off('user.created', handler);
    expect(emitter.isRegistered('user.*')).toBe(true);

    emitter.off('user.*', handler);
    expect(emitter.isRegistered('user.*')).toBe(false);
  });

  /* Regular handlers are collected when the emit starts and one-time handlers
   * only after the regular ones have run, which decides what a removal made
   * during an emit can still stop. */
  test('during an emit, removal stops one-time handlers but not regular ones already collected', () => {
    const calls: string[] = [];
    const regular = () => calls.push('regular');
    const oneTime = () => calls.push('once');

    emitter.on('evt', () => {
      calls.push('remover');
      emitter.off('evt', regular);
      emitter.off('evt', oneTime);
    }, Emitter.HIGH_PRIORITY);
    emitter.on('evt', regular);
    emitter.once('evt', oneTime);

    emitter.trigger('evt', null);
    expect(calls).toEqual(['remover', 'regular']);

    emitter.trigger('evt', null);
    expect(calls).toEqual(['remover', 'regular', 'remover']);
  });

  test('an unknown handler removes nothing and does not throw', () => {
    emitter.on('evt', () => { });

    expect(() => emitter.off('evt', () => { })).not.toThrow();
    expect(emitter.isRegistered('evt')).toBe(true);
  });

  test('unsubscribe accepts a handler too', () => {
    const handler = () => { };

    emitter.subscribe('evt', handler);
    emitter.unsubscribe('evt', handler);

    expect(emitter.isRegistered('evt')).toBe(false);
  });

  /* A defined value that is not a function is a mistake. Treating it as "no
   * handler" would remove every handler in the namespace, so nothing is
   * removed and the mistake is reported instead of thrown. */
  test('a handler argument other than a function, undefined or null removes nothing and warns', () => {
    const warnings: string[] = [];
    const warned = new Emitter({ onWarning: (message) => warnings.push(message) });
    warned.on('evt', 'ns', () => { });

    expect(() => (warned as any).off('evt', 'ns', 'not-a-function')).not.toThrow();
    expect(() => (warned as any).off('evt', 'ns', 42)).not.toThrow();

    expect(warned.isRegistered('evt', 'ns')).toBe(true);
    expect(warnings).toEqual([
      'The handler to remove from event evt is not a function, so nothing was removed',
      'The handler to remove from event evt is not a function, so nothing was removed'
    ]);
  });

  /* Forwarding every parameter, even ones the caller left out, is the usual
   * way to wrap or override unregister, so an undefined or null handler has
   * to mean "no handler", as it did in 3.1.0. */
  test('an undefined or null handler argument means no handler', () => {
    emitter.on('evt', 'ns', () => { });
    emitter.on('other', 'ns', () => { });

    (emitter as any).off('evt', 'ns', undefined);
    (emitter as any).off('other', 'ns', null);

    expect(emitter.isRegistered('evt', 'ns')).toBe(false);
    expect(emitter.isRegistered('other', 'ns')).toBe(false);
  });

  test('a subclass that forwards fixed parameters supports every form', () => {
    class Bus extends Emitter {
      unregister(name: string, namespace?: any, func?: any): void {
        super.unregister(name, namespace, func);
      }
    }
    const bus = new Bus();
    const calls: string[] = [];
    const first = () => calls.push('first');
    const second = () => calls.push('second');

    bus.on('evt', 'ns', first);
    bus.on('evt', 'ns', second);
    bus.off('evt', 'ns', first);
    bus.trigger('evt', null);
    expect(calls).toEqual(['second']);

    bus.off('evt', 'ns');
    expect(bus.isRegistered('evt', 'ns')).toBe(false);

    bus.on('evt', first);
    bus.off('evt');
    expect(bus.isRegistered('evt')).toBe(false);
  });

  test('off(name, undefined) with two arguments still means the default namespace', () => {
    emitter.on('evt', () => { });

    emitter.off('evt', undefined);

    expect(emitter.isRegistered('evt')).toBe(false);
  });

  test('off(name, undefined, handler) removes the handler from the default namespace', () => {
    const calls: string[] = [];
    const first = () => calls.push('first');
    const second = () => calls.push('second');

    emitter.on('evt', first);
    emitter.on('evt', second);
    emitter.off('evt', undefined, first);

    emitter.trigger('evt', null);
    expect(calls).toEqual(['second']);
  });

  test('an empty name removes nothing, even with a handler', () => {
    const handler = () => { };

    emitter.on('evt', handler);
    emitter.off('', handler);

    expect(emitter.isRegistered('evt')).toBe(true);
  });
});
