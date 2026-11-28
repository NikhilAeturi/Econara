import vm from "node:vm";
import crypto from "node:crypto";
import { CapabilityExecutionContext } from "../kernel/capability-sdk";
import { EconaraDomainError } from "../kernel/errors";

export class BYOCSandboxError extends EconaraDomainError {
  constructor(message: string, code = "ERR_BYOC_SANDBOX", details: Record<string, unknown> = {}) {
    super(message, code, details);
    this.name = "BYOCSandboxError";
  }
}

export class BYOCTimedOutError extends BYOCSandboxError {
  constructor(timeoutMs: number, details: Record<string, unknown> = {}) {
    super(`Execution timed out after ${timeoutMs}ms`, "ERR_BYOC_TIMEOUT", { timeoutMs, ...details });
    this.name = "BYOCTimedOutError";
  }
}

/**
 * Serializes values crossing from VM realm to host realm.
 * Guarantees that only plain JSON-serializable primitives and data structures cross into host memory,
 * preventing untrusted realm prototypes, functions, proxies, and getters from being ingested.
 */
export function toHostValue(val: unknown, context?: vm.Context, timeoutMs = 500): unknown {
  if (context) {
    return safeSerializeGuestValue(val, context, timeoutMs);
  }
  if (val === undefined || val === null) return val;
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") return val;
  if (typeof val === "object") {
    try {
      return JSON.parse(JSON.stringify(val));
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/**
 * Safely serializes guest realm values inside the VM realm under an enforced CPU timeout.
 * Prevents blocking or infinite loop getters from monopolizing the host Node.js event loop.
 */
export function safeSerializeGuestValue(
  val: unknown,
  context: vm.Context,
  timeoutMs: number,
  throwOnTimeout = false
): unknown {
  if (val === undefined || val === null) return val;
  if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") return val;
  if (typeof val === "object") {
    try {
      (context as any).__pending_serialize__ = val;
      const effectiveTimeout = Number.isFinite(timeoutMs)
        ? Math.max(10, Math.min(timeoutMs, 500))
        : 500;
      const jsonStr = vm.runInContext(
        "JSON.stringify(__pending_serialize__)",
        context,
        { timeout: effectiveTimeout }
      );
      if (typeof jsonStr === "string") {
        return JSON.parse(jsonStr);
      }
      return undefined;
    } catch (err: any) {
      const isTimeout =
        err?.message?.includes("timed out") ||
        err?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT";
      if (isTimeout && throwOnTimeout) {
        throw new BYOCTimedOutError(timeoutMs, {
          phase: "return_value_serialization",
          originalError: err?.message || String(err),
        });
      }
      return undefined;
    } finally {
      try {
        (context as any).__pending_serialize__ = undefined;
      } catch {}
    }
  }
  return undefined;
}

/**
 * Shields a bridge function so that untrusted code in the VM realm
 * cannot traverse constructor or prototype chains to reach host objects.
 * Thrown exceptions are converted into realm-native errors so that host Error
 * constructors never cross the boundary.
 */
export function shieldFunction<T extends (...args: any[]) => any>(
  fn: T,
  realmError?: (msg: string) => any
): T {
  const bound = (...args: any[]) => {
    try {
      const res = fn(...args);
      if (res && typeof res.then === "function" && typeof res.catch === "function") {
        return res.catch((err: any) => {
          const msg = String(err?.message || err);
          if (realmError) {
            throw realmError(msg);
          }
          const safeErr = new Error(msg);
          Object.setPrototypeOf(safeErr, null);
          Object.defineProperty(safeErr, "constructor", { value: undefined, writable: false, configurable: false });
          Object.defineProperty(safeErr, "prototype", { value: undefined, writable: false, configurable: false });
          throw safeErr;
        });
      }
      return res;
    } catch (err: any) {
      const msg = String(err?.message || err);
      if (realmError) {
        throw realmError(msg);
      }
      const safeErr = new Error(msg);
      Object.setPrototypeOf(safeErr, null);
      Object.defineProperty(safeErr, "constructor", { value: undefined, writable: false, configurable: false });
      Object.defineProperty(safeErr, "prototype", { value: undefined, writable: false, configurable: false });
      throw safeErr;
    }
  };
  Object.setPrototypeOf(bound, null);
  Object.defineProperty(bound, "constructor", { value: undefined, writable: false, configurable: false });
  Object.defineProperty(bound, "prototype", { value: undefined, writable: false, configurable: false });
  return bound as unknown as T;
}

/**
 * Creates a hardened, deterministic VM execution context.
 */
function createHardenedContext(
  input: unknown,
  ctx: CapabilityExecutionContext,
  activeTimers?: Map<number, NodeJS.Timeout>,
  timeoutMs = 3000
): vm.Context {
  // Null-prototype context object prevents this.constructor escaping to host Object
  const contextObj: Record<string, any> = Object.create(null);

  // Nullified sensitive host objects
  contextObj.process = undefined;
  contextObj.require = undefined;
  contextObj.module = { exports: undefined };
  contextObj.exports = {};
  contextObj.global = undefined;
  contextObj.globalThis = undefined;

  // Pre-define __pending_serialize__ as non-configurable data property to prevent guest setter traps
  Object.defineProperty(contextObj, "__pending_serialize__", {
    value: undefined,
    writable: true,
    configurable: false,
    enumerable: false,
  });

  // Realm isolation: Built-ins (Object, Array, Promise, Error, Math, Date, JSON, etc.)
  // are provided automatically by Node.js VM realm and are completely isolated from host prototypes.
  const context = vm.createContext(contextObj);
  (context as any).globalThis = context;

  // Pre-define __pending_serialize__ on context proxy as well to ensure non-configurable data property in realm
  Object.defineProperty(context, "__pending_serialize__", {
    value: undefined,
    writable: true,
    configurable: false,
    enumerable: false,
  });

  // Remediate CallSite Introspection: Lock down Error in realm to prevent host frame leakage
  vm.runInContext(
    `
    Object.defineProperty(Error, "prepareStackTrace", {
      value: undefined,
      writable: false,
      configurable: false,
    });
    Object.freeze(Error);
    Object.freeze(JSON);

    const _origDefProp = Object.defineProperty;
    Object.defineProperty = function(obj, prop, desc) {
      if ((obj === globalThis || obj === undefined) && prop === "__pending_serialize__") {
        throw new TypeError("Cannot redefine property: __pending_serialize__");
      }
      return _origDefProp.call(Object, obj, prop, desc);
    };

    const _origReject = Promise.reject;
    Promise.reject = function(reason) {
      const p = _origReject.call(Promise, reason);
      p.catch(() => {});
      return p;
    };
  `,
    context
  );

  // Seal JSON on context to prevent globalThis.JSON replacement and return value spoofing
  const realmJSON = vm.runInContext("JSON", context);
  Object.defineProperty(context, "JSON", {
    value: Object.freeze(realmJSON),
    writable: false,
    configurable: false,
    enumerable: false,
  });

  const RealmError = vm.runInContext("Error", context);
  const realmErrorFactory = (msg: string) => new RealmError(msg);
  const realmJSONParse = vm.runInContext("JSON.parse", context);

  const shield = <F extends (...args: any[]) => any>(f: F) => shieldFunction(f, realmErrorFactory);

  const toRealmValue = (val: unknown): unknown => {
    if (val === undefined || val === null) return val;
    if (typeof val === "string" || typeof val === "number" || typeof val === "boolean") return val;
    if (typeof val === "object") {
      try {
        return realmJSONParse(JSON.stringify(val));
      } catch {
        return undefined;
      }
    }
    return undefined;
  };

  const safeConsole = Object.create(null);
  safeConsole.log = shield(() => {});
  safeConsole.warn = shield(() => {});
  safeConsole.error = shield(() => {});
  safeConsole.info = shield(() => {});

  const safeCrypto = Object.create(null);
  safeCrypto.randomUUID = shield(() => crypto.randomUUID());
  safeCrypto.createHash = shield((algorithm: string) => {
    const h = crypto.createHash(algorithm);
    const hashObj = Object.create(null);
    hashObj.update = shield((data: string) => {
      h.update(data);
      const digesterObj = Object.create(null);
      digesterObj.digest = shield((encoding?: crypto.BinaryToTextEncoding | string) => {
        if (encoding === "hex" || encoding === "base64" || encoding === "utf8") {
          return h.digest(encoding as crypto.BinaryToTextEncoding);
        }
        // If encoding is omitted, 'buffer', or unsupported, return hex string. NEVER return a host Buffer!
        return h.digest("hex");
      });
      return digesterObj;
    });
    return hashObj;
  });

  const timerMap = activeTimers || new Map<number, NodeJS.Timeout>();
  let nextTimerId = 1;
  const safeSetTimeout = shield((fn: (...args: any[]) => any, ms?: number) => {
    const id = nextTimerId++;
    const t = setTimeout(() => {
      timerMap.delete(id);
      if (typeof fn === "function") {
        try {
          const res: any = fn();
          if (res && typeof res.catch === "function") {
            res.catch(() => {});
          }
        } catch {
          // Swallow untrusted timer exception to protect host Node.js event loop from crashing
        }
      }
    }, typeof ms === "number" ? ms : 0);
    timerMap.set(id, t);
    return id;
  });
  const safeClearTimeout = shield((id: any) => {
    if (typeof id === "number") {
      const t = timerMap.get(id);
      if (t) {
        clearTimeout(t);
        timerMap.delete(id);
      }
    }
  });

  context.console = safeConsole;
  context.crypto = safeCrypto;
  context.setTimeout = safeSetTimeout;
  context.clearTimeout = safeClearTimeout;

  // Bind input in context realm to prevent host prototype pollution / constructor escape
  (context as any).input = toRealmValue(input);

  // Scoped context bridges shielded against prototype and constructor traversal
  const bridgeCtx = Object.create(null);
  bridgeCtx.getState = shield((key: string) => toRealmValue(ctx.getState?.(key)));
  bridgeCtx.setState = shield((key: string, val: unknown) =>
    ctx.setState?.(key, safeSerializeGuestValue(val, context, timeoutMs))
  );
  bridgeCtx.recordRead = shield((key: string, ver?: string | number) => ctx.recordRead?.(key, ver));
  bridgeCtx.recordWrite = shield((key: string, delta: any) =>
    ctx.recordWrite?.(key, safeSerializeGuestValue(delta, context, timeoutMs) as any)
  );
  bridgeCtx.recordEvent = shield((name: string, payload: any) => {
    const serializedPayload = safeSerializeGuestValue(
      payload && typeof payload === "object" ? payload : { value: payload },
      context,
      timeoutMs
    );
    return ctx.recordEvent?.(name, serializedPayload as any);
  });
  bridgeCtx.attachEvidence = shield((evidence: any) =>
    ctx.attachEvidence?.(safeSerializeGuestValue(evidence, context, timeoutMs) as any)
  );

  (context as any).ctx = bridgeCtx;
  return context;
}

/**
 * Wraps user source code to support multiple export conventions:
 * 1. module.exports = async function(input, ctx) { ... }
 * 2. async function handler(input, ctx) { ... }
 * 3. async function execute(input, ctx) { ... }
 * 4. Anonymous function expression (async (input, ctx) => { ... })
 * 5. Direct imperative logic assigning result or returning a value.
 */
function wrapSourceCode(rawCode: string): string {
  const trimmed = rawCode.trim();
  // Check if rawCode is already a single callable expression e.g. "(input, ctx) => ..."
  if (
    trimmed.startsWith("(") &&
    (trimmed.includes("=>") || trimmed.includes("function")) &&
    trimmed.endsWith(")")
  ) {
    return `
      "use strict";
      (async function() {
        const fn = ${trimmed};
        return await fn(input, ctx);
      })();
    `;
  }

  return `
    "use strict";
    (async function() {
      let module = { exports: undefined };
      let exports = module.exports;
      let handler = undefined;
      let execute = undefined;
      let result = undefined;

      ${rawCode}

      const candidateFn = module.exports || handler || execute;
      if (typeof candidateFn === "function") {
        return await candidateFn(input, ctx);
      }
      if (typeof result !== "undefined") {
        return result;
      }
      return module.exports;
    })();
  `;
}

/**
 * Validates syntax of user code without running it.
 */
export function validateSourceSyntax(code: string): { valid: boolean; error?: string } {
  try {
    const wrapped = wrapSourceCode(code);
    new vm.Script(wrapped, { filename: "byoc-validator.js" });
    return { valid: true };
  } catch (err: any) {
    return { valid: false, error: err?.message || String(err) };
  }
}

let activeSandboxExecutions = 0;
let originalProcessEmit: typeof process.emit | undefined;

function acquireUnhandledRejectionTrap(): () => void {
  if (activeSandboxExecutions === 0) {
    originalProcessEmit = process.emit;
    (process as any).emit = function (name: string, ...args: any[]) {
      if (name === "unhandledRejection") {
        // Quarantine / swallow unhandled promise rejection from untrusted sandbox execution
        return true;
      }
      return originalProcessEmit!.apply(this, [name, ...args] as any);
    };
  }
  activeSandboxExecutions++;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    setImmediate(() => {
      activeSandboxExecutions--;
      if (activeSandboxExecutions <= 0) {
        activeSandboxExecutions = 0;
        if (originalProcessEmit) {
          process.emit = originalProcessEmit;
          originalProcessEmit = undefined;
        }
      }
    });
  };
}

/**
 * Executes user-provided code within an isolated VM context with CPU and async timeout enforcement.
 */
export async function executeSandboxedHandler<TInput = unknown, TOutput = unknown>(
  code: string,
  input: TInput,
  ctx: CapabilityExecutionContext,
  timeoutMs = 3000
): Promise<TOutput> {
  const wrapped = wrapSourceCode(code);
  const activeTimers = new Map<number, NodeJS.Timeout>();
  const context = createHardenedContext(input, ctx, activeTimers, timeoutMs);
  const releaseUnhandledTrap = acquireUnhandledRejectionTrap();

  let timerId: NodeJS.Timeout | undefined;
  try {
    let script: vm.Script;
    try {
      script = new vm.Script(wrapped, {
        filename: "byoc-module.js",
      });
    } catch (compileErr: any) {
      throw new BYOCSandboxError(`Code compilation failed: ${compileErr.message}`, "ERR_BYOC_COMPILE", {
        originalError: compileErr.message,
      });
    }

    // 1. Run in VM with CPU timeout (detects synchronous infinite loops)
    let executionPromise: Promise<TOutput>;
    try {
      executionPromise = script.runInContext(context, {
        timeout: timeoutMs,
        breakOnSigint: true,
      });
    } catch (syncErr: any) {
      for (const t of activeTimers.values()) clearTimeout(t);
      activeTimers.clear();
      if (syncErr.message?.includes("timed out") || syncErr.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") {
        throw new BYOCTimedOutError(timeoutMs, { phase: "synchronous_execution" });
      }
      throw new BYOCSandboxError(`Sandbox execution failed: ${syncErr.message}`, "ERR_BYOC_RUNTIME", {
        originalError: syncErr.message,
      });
    }

    // 2. Race against async timer for asynchronous hangs
    const timeoutPromise = new Promise<never>((_, reject) => {
      timerId = setTimeout(() => {
        reject(new BYOCTimedOutError(timeoutMs, { phase: "asynchronous_resolution" }));
      }, timeoutMs);
    });

    try {
      const result = await Promise.race([executionPromise, timeoutPromise]);
      try {
        return safeSerializeGuestValue(result, context, timeoutMs, true) as TOutput;
      } catch (serializeErr: any) {
        if (serializeErr instanceof BYOCTimedOutError) {
          throw serializeErr;
        }
        if (
          serializeErr?.message?.includes("timed out") ||
          serializeErr?.code === "ERR_SCRIPT_EXECUTION_TIMEOUT"
        ) {
          throw new BYOCTimedOutError(timeoutMs, {
            phase: "return_value_serialization",
            originalError: serializeErr?.message,
          });
        }
        throw serializeErr;
      }
    } catch (asyncErr: any) {
      if (asyncErr instanceof BYOCTimedOutError) {
        throw asyncErr;
      }
      if (asyncErr.message?.includes("timed out") || asyncErr.code === "ERR_SCRIPT_EXECUTION_TIMEOUT") {
        throw new BYOCTimedOutError(timeoutMs, { phase: "vm_resolution" });
      }
      throw new BYOCSandboxError(`Sandbox execution rejected: ${asyncErr.message}`, "ERR_BYOC_EXECUTION", {
        originalError: asyncErr.message,
      });
    }
  } finally {
    if (timerId) clearTimeout(timerId);
    for (const t of activeTimers.values()) clearTimeout(t);
    activeTimers.clear();
    releaseUnhandledTrap();
  }
}
