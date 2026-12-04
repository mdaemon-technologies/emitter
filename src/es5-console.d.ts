/*
 * The console methods the source calls, for tsconfig.es5.json only. That
 * check uses the ES5 library alone and leaves out dom, which has referenced
 * es2015 since TypeScript 6 and would let ES2015 calls such as
 * Array.prototype.find through. tsconfig.json leaves this file out, since its
 * dom library declares console.
 */

declare const console: {
  warn(...data: unknown[]): void;
  error(...data: unknown[]): void;
};
