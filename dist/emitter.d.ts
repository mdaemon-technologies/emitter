type Callback = (...args: any) => void;

type WarningHandler = (message: string) => void;
type ErrorHandler = (error: any, name: string) => void;

interface IEmitterConfig {
  readonly maxListeners: number;
  readonly maxOnceListeners: number;
  readonly onWarning: WarningHandler;
  readonly onError: ErrorHandler;
}

/* A rest parameter of tuples rather than overloads, so that a subclass can
 * still override unregister with the 3.1.0 signature (name, namespace?). An
 * overload with a handler second rejected that override with TS2416. The
 * forms are (namespace?), (func, namespace?) and (namespace, func). The tuple
 * elements are unlabeled because labels need TypeScript 4.0. */
type UnregisterArgs =
  | [string?]
  | [Callback, string?]
  | [string | undefined, Callback];

interface IEvent {
  name: string;
  namespace: string;
  func: Callback;
  priority: number;
}

declare class Emitter {
  constructor(config?: Partial<IEmitterConfig>);
  readonly config: IEmitterConfig;
  getEvents(name: string): IEvent[];
  register(name: string, func: Callback, priority?: number): void;
  register(name: string, namespace: string, func: Callback, priority?: number): void;
  register(name: string, func: Callback, namespace: string): void;
  on(name: string, func: Callback, priority?: number): void;
  on(name: string, namespace: string, func: Callback, priority?: number): void;
  on(name: string, func: Callback, namespace: string): void;
  subscribe(name: string, func: Callback, priority?: number): void;
  subscribe(name: string, namespace: string, func: Callback, priority?: number): void;
  subscribe(name: string, func: Callback, namespace: string): void;
  once(name: string, func: Callback): void;
  once(name: string, namespace: string, func: Callback): void;
  onMany(namespace: string, obj: { [key: string]: Callback }): void;
  unregister(name: string, ...args: UnregisterArgs): void;
  off(name: string, ...args: UnregisterArgs): void;
  unsubscribe(name: string, ...args: UnregisterArgs): void;
  offAll(namespace?: string | null): void;
  triggerOneTime(name: string, data?: any): void;
  trigger(name: string, data?: any): void;
  emit(name: string, data?: any): void;
  publish(name: string, data?: any): void;
  propagate(data: any, name: string): void;
  isRegistered(name: string, namespace?: string): boolean;
  static HIGH_PRIORITY: number;
  static NORMAL_PRIORITY: number;
  static LOW_PRIORITY: number;
}

export default Emitter;
export { Callback, IEmitterConfig, IEvent, WarningHandler, ErrorHandler, UnregisterArgs };
