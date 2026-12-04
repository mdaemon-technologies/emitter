/*
 * Compile-time test of tsconfig.es5.json, which checks the source against an
 * ES5 runtime (npm run typecheck). Each line below needs ES2015 at runtime, so
 * each must be an error there, and its directive expects one; if the error
 * goes away, the unused directive fails the check. tsconfig.json leaves this
 * file out, since everything here is valid for its ES2022 target.
 */

/* Comes from the library: the dom library has referenced es2015 since
 * TypeScript 6, so including it would let this through. */
// @ts-expect-error Array.prototype.find is ES2015, not part of the ES5 library
export const found = [1].find((value: number) => value > 0);

/* The next two need the ES5 target: the #private field comes from the target
 * alone, the async function from the target together with a library that has
 * no Promise constructor. transpileModule reports neither, and lowers them to
 * ES5 syntax that calls WeakMap and Promise, so the bundle tests would pass
 * and an ES5 runtime would throw. */
export class PrivateField {
  // @ts-expect-error a #private field needs WeakMap once lowered to ES5
  #value = 1;

  /**
   * Reads the private field, so it is not reported as unused.
   * @returns {number} the field's value
   */
  get value(): number {
    return this.#value;
  }
}

/**
 * An async function, which needs Promise once lowered to ES5.
 * @returns {Promise<number>} a promise of 1
 */
// @ts-expect-error an async function needs the Promise constructor in ES5
export async function asyncFunction(): Promise<number> {
  return 1;
}
