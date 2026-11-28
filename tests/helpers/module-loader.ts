/**
 * Typed Module Loader for Econara Subsystems
 * 
 * Provides dynamic loading and availability checks for core subsystems:
 * - `@/lib/kernel`  (Foundation types, errors, builder, runtime)
 * - `@/lib/crypto`  (Cryptographic ledger, Merkle trees, Ed25519)
 * - `@/lib/runtime` (Part A: World Model, Footprints, Governance, Gateway)
 * - `@/lib/network` (Part B: BOC network, Valueflows, Escrow, Federated mesh)
 * - `@/lib/sagas`   (Distributed sagas, coordinator, LIFO compensation, durable log)
 */

export type KernelModule = typeof import('@/lib/kernel');

export interface CryptoModule {
  hashCanonical?: (data: unknown) => string;
  generateKeyPair?: (seed?: string) => { publicKey: string; privateKey: string };
  signPayload?: (payload: unknown, privateKey: string) => string;
  verifySignature?: (payload: unknown, signature: string, publicKey: string) => boolean;
  MerkleTree?: any;
  CryptographicLedger?: any;
  [key: string]: unknown;
}

export interface RuntimeModule {
  WorldModel?: any;
  StateFootprintTracker?: any;
  CompanyGateway?: any;
  CapabilityRegistry?: any;
  GovernanceEngine?: any;
  ActionRuntime?: any;
  [key: string]: unknown;
}

export interface NetworkModule {
  BOCNetwork?: any;
  Commitment?: any;
  EvidenceVerifier?: any;
  FederatedNetwork?: any;
  [key: string]: unknown;
}

export interface SagasModule {
  SagaCoordinator?: any;
  SagaStep?: any;
  SagaLog?: any;
  [key: string]: unknown;
}

export class ModuleNotImplementedError extends Error {
  public readonly moduleSpecifier: string;
  constructor(moduleSpecifier: string, originalError?: Error) {
    super(
      `Subsystem module '${moduleSpecifier}' is not yet implemented or cannot be resolved: ${originalError?.message ?? ''}`
    );
    this.name = 'ModuleNotImplementedError';
    this.moduleSpecifier = moduleSpecifier;
  }
}

/**
 * Checks whether an error indicates that the module was not found.
 */
function isNotFoundError(err: any): boolean {
  return (
    err?.code === 'ERR_MODULE_NOT_FOUND' ||
    err?.code === 'MODULE_NOT_FOUND' ||
    /Cannot find module/.test(err?.message ?? '')
  );
}

/**
 * Dynamically loads any module by specifier.
 * Throws `ModuleNotImplementedError` if the module cannot be found.
 */
export async function loadModule<T = unknown>(moduleSpecifier: string): Promise<T> {
  try {
    const mod = await import(moduleSpecifier);
    return mod as T;
  } catch (err: any) {
    if (isNotFoundError(err)) {
      throw new ModuleNotImplementedError(moduleSpecifier, err);
    }
    throw err;
  }
}

/**
 * Attempts to dynamically load a module, returning `null` if the module does not exist.
 */
export async function tryLoadModule<T = unknown>(moduleSpecifier: string): Promise<T | null> {
  try {
    const mod = await import(moduleSpecifier);
    return mod as T;
  } catch (err: any) {
    if (isNotFoundError(err)) {
      return null;
    }
    throw err;
  }
}

/**
 * Returns true if the module exists and can be imported, false otherwise.
 */
export async function isModuleAvailable(moduleSpecifier: string): Promise<boolean> {
  try {
    await import(moduleSpecifier);
    return true;
  } catch (err: any) {
    if (isNotFoundError(err)) {
      return false;
    }
    // If there is another error (e.g. syntax error in module), rethrow to avoid masking
    throw err;
  }
}

/**
 * Loads the core `@/lib/kernel` module.
 */
export async function loadKernel(): Promise<KernelModule> {
  return loadModule<KernelModule>('@/lib/kernel');
}

/**
 * Loads the `@/lib/crypto` module.
 */
export async function loadCrypto(): Promise<CryptoModule> {
  return loadModule<CryptoModule>('@/lib/crypto');
}

/**
 * Loads the `@/lib/runtime` module.
 */
export async function loadRuntime(): Promise<RuntimeModule> {
  return loadModule<RuntimeModule>('@/lib/runtime');
}

/**
 * Loads the `@/lib/network` module.
 */
export async function loadNetwork(): Promise<NetworkModule> {
  return loadModule<NetworkModule>('@/lib/network');
}

/**
 * Loads the `@/lib/sagas` module.
 */
export async function loadSagas(): Promise<SagasModule> {
  return loadModule<SagasModule>('@/lib/sagas');
}

/**
 * Helper to check kernel availability.
 */
export async function isKernelAvailable(): Promise<boolean> {
  return isModuleAvailable('@/lib/kernel');
}

/**
 * Helper to check crypto subsystem availability.
 */
export async function isCryptoAvailable(): Promise<boolean> {
  return isModuleAvailable('@/lib/crypto');
}

/**
 * Helper to check runtime subsystem availability.
 */
export async function isRuntimeAvailable(): Promise<boolean> {
  return isModuleAvailable('@/lib/runtime');
}

/**
 * Helper to check network subsystem availability.
 */
export async function isNetworkAvailable(): Promise<boolean> {
  return isModuleAvailable('@/lib/network');
}

/**
 * Helper to check sagas subsystem availability.
 */
export async function isSagasAvailable(): Promise<boolean> {
  return isModuleAvailable('@/lib/sagas');
}
