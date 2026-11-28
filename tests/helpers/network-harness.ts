/**
 * Zero-Mock Federated Network Test Harness
 * 
 * Provides an in-memory multi-company network harness with:
 * - Deterministic or random Ed25519 identity generation per company
 * - Genuine asymmetric signature validation on inbound and outbound gateways
 * - Mutual cryptographic authentication between peer enterprise runtimes
 * - In-memory message routing, transit auditing, and partition simulation
 */

import * as crypto from 'node:crypto';
import {
  KeyPair,
  generateDeterministicKeyPair,
  signPayload,
  verifySignature,
} from './crypto-helpers';

export interface CompanyIdentity {
  companyId: string;
  name: string;
  keyPair: KeyPair;
}

export interface SignedGatewayRequest<T = unknown> {
  id: string;
  sourceCompanyId: string;
  targetCompanyId: string;
  action: string;
  payload: T;
  timestamp: string;
  signature: string;
  nonce?: string;
}

export interface SignedGatewayResponse<T = unknown> {
  requestId: string;
  sourceCompanyId: string;
  targetCompanyId: string;
  success: boolean;
  data?: T;
  error?: string;
  timestamp: string;
  signature: string;
}

export type GatewayHandler<TInput = any, TOutput = any> = (
  request: SignedGatewayRequest<TInput>
) => Promise<TOutput> | TOutput;

export interface TransitRecord {
  id: string;
  timestamp: string;
  sourceCompanyId: string;
  targetCompanyId: string;
  action: string;
  requestSignature: string;
  responseSignature?: string;
  success: boolean;
  error?: string;
}

import {
  GatewaySecurityError,
  InvalidSignatureError,
  UnknownCompanyError,
  NetworkPartitionError,
} from "../../src/lib/runtime";

export {
  GatewaySecurityError,
  InvalidSignatureError,
  UnknownCompanyError,
  NetworkPartitionError,
};
export { GatewaySecurityError as NetworkHarnessError };

/**
 * In-memory company gateway providing Ed25519-signed ingress and egress.
 */
export class InMemoryCompanyGateway {
  public readonly companyId: string;
  public readonly name: string;
  private readonly keyPair: KeyPair;
  private readonly network: FederatedNetworkHarness;
  private readonly handlers: Map<string, GatewayHandler> = new Map();

  constructor(company: CompanyIdentity, network: FederatedNetworkHarness) {
    this.companyId = company.companyId;
    this.name = company.name;
    this.keyPair = company.keyPair;
    this.network = network;
  }

  public getPublicKey(): string {
    return this.keyPair.publicKey;
  }

  /**
   * Registers a business operation handler for incoming gateway requests.
   */
  public registerHandler<TInput = unknown, TOutput = unknown>(
    action: string,
    handler: GatewayHandler<TInput, TOutput>
  ): this {
    this.handlers.set(action, handler);
    return this;
  }

  /**
   * Unregisters a previously registered handler.
   */
  public unregisterHandler(action: string): boolean {
    return this.handlers.delete(action);
  }

  /**
   * Dispatches an authenticated outbound request to a target company gateway.
   * Signs the request payload with the sender's private key.
   * Verifies the target company's signature on the received response.
   */
  public async dispatchOutbound<TInput = unknown, TOutput = unknown>(
    targetCompanyId: string,
    action: string,
    payload: TInput
  ): Promise<SignedGatewayResponse<TOutput>> {
    const requestId = crypto.randomUUID();
    const timestamp = new Date().toISOString();

    const unsignedBody = {
      id: requestId,
      sourceCompanyId: this.companyId,
      targetCompanyId,
      action,
      payload,
      timestamp,
    };

    const signature = signPayload(unsignedBody, this.keyPair.privateKey);

    const signedRequest: SignedGatewayRequest<TInput> = {
      ...unsignedBody,
      signature,
    };

    // Route through federated interconnect
    const response = await this.network.route<TInput, TOutput>(signedRequest);

    // Verify response signature from target company
    const targetCompany = this.network.getCompany(targetCompanyId);
    if (!targetCompany) {
      throw new UnknownCompanyError(targetCompanyId);
    }

    const { signature: respSig, ...respBody } = response;
    const isValidResp = verifySignature(respBody, respSig, targetCompany.keyPair.publicKey);
    if (!isValidResp) {
      throw new InvalidSignatureError(
        `Response from '${targetCompanyId}' contains an invalid Ed25519 signature`
      );
    }

    return response;
  }

  /**
   * Processes an incoming authenticated request.
   * 1. Validates sender's digital signature using sender's registered public key.
   * 2. Executes the registered handler for the requested action.
   * 3. Signs the response with this company's private key.
   */
  public async submitInbound<TInput = unknown, TOutput = unknown>(
    request: SignedGatewayRequest<TInput>
  ): Promise<SignedGatewayResponse<TOutput>> {
    const sender = this.network.getCompany(request.sourceCompanyId);
    if (!sender) {
      throw new UnknownCompanyError(request.sourceCompanyId);
    }

    // Verify sender signature
    const { signature, nonce: _nonce, ...unsignedReq } = request;
    const isAuthentic = verifySignature(unsignedReq, signature, sender.keyPair.publicKey);
    if (!isAuthentic) {
      throw new InvalidSignatureError(
        `Inbound request from '${request.sourceCompanyId}' failed signature verification`
      );
    }

    const handler = this.handlers.get(request.action);
    let success = true;
    let data: TOutput | undefined;
    let error: string | undefined;

    if (!handler) {
      success = false;
      error = `No handler registered for action '${request.action}' on gateway '${this.companyId}'`;
    } else {
      try {
        data = await handler(request);
      } catch (err: any) {
        success = false;
        error = err?.message ?? String(err);
      }
    }

    const timestamp = new Date().toISOString();
    const respBody = {
      requestId: request.id,
      sourceCompanyId: this.companyId,
      targetCompanyId: request.sourceCompanyId,
      success,
      data,
      error,
      timestamp,
    };

    const respSignature = signPayload(respBody, this.keyPair.privateKey);

    return {
      ...respBody,
      signature: respSignature,
    };
  }
}

/**
 * In-memory Federated Network Harness.
 * Connects multiple independent company gateways into an authenticated mesh.
 */
export class FederatedNetworkHarness {
  private readonly companies: Map<string, CompanyIdentity> = new Map();
  private readonly gateways: Map<string, InMemoryCompanyGateway> = new Map();
  private readonly transitLog: TransitRecord[] = [];
  private readonly partitions: Set<string> = new Set();

  /**
   * Registers a new company identity with genuine Ed25519 keys and gateway.
   */
  public registerCompany(
    companyId: string,
    name?: string,
    seed?: string
  ): CompanyIdentity {
    const companyName = name ?? `Company-${companyId}`;
    const keyPair = generateDeterministicKeyPair(seed ?? companyId);

    const identity: CompanyIdentity = {
      companyId,
      name: companyName,
      keyPair,
    };

    this.companies.set(companyId, identity);
    const gateway = new InMemoryCompanyGateway(identity, this);
    this.gateways.set(companyId, gateway);

    return identity;
  }

  public getCompany(companyId: string): CompanyIdentity | undefined {
    return this.companies.get(companyId);
  }

  public getGateway(companyId: string): InMemoryCompanyGateway {
    const gateway = this.gateways.get(companyId);
    if (!gateway) {
      throw new UnknownCompanyError(companyId);
    }
    return gateway;
  }

  public getCompanies(): CompanyIdentity[] {
    return Array.from(this.companies.values());
  }

  public hasCompany(companyId: string): boolean {
    return this.companies.has(companyId);
  }

  /**
   * Creates a simulated bidirectional partition between two companies.
   */
  public partition(companyA: string, companyB: string): void {
    this.partitions.add(`${companyA}<->${companyB}`);
    this.partitions.add(`${companyB}<->${companyA}`);
  }

  /**
   * Heals partitions between companies or heals all if no arguments given.
   */
  public heal(companyA?: string, companyB?: string): void {
    if (companyA && companyB) {
      this.partitions.delete(`${companyA}<->${companyB}`);
      this.partitions.delete(`${companyB}<->${companyA}`);
    } else {
      this.partitions.clear();
    }
  }

  /**
   * Routes an authenticated request between company gateways.
   */
  public async route<TInput = unknown, TOutput = unknown>(
    request: SignedGatewayRequest<TInput>
  ): Promise<SignedGatewayResponse<TOutput>> {
    const { sourceCompanyId, targetCompanyId } = request;

    // Check for network partition
    if (this.partitions.has(`${sourceCompanyId}<->${targetCompanyId}`)) {
      const partitionError = new NetworkPartitionError(sourceCompanyId, targetCompanyId);
      this.transitLog.push({
        id: request.id,
        timestamp: new Date().toISOString(),
        sourceCompanyId,
        targetCompanyId,
        action: request.action,
        requestSignature: request.signature,
        success: false,
        error: partitionError.message,
      });
      throw partitionError;
    }

    const targetGateway = this.gateways.get(targetCompanyId);
    if (!targetGateway) {
      const unknownError = new UnknownCompanyError(targetCompanyId);
      this.transitLog.push({
        id: request.id,
        timestamp: new Date().toISOString(),
        sourceCompanyId,
        targetCompanyId,
        action: request.action,
        requestSignature: request.signature,
        success: false,
        error: unknownError.message,
      });
      throw unknownError;
    }

    try {
      const response = await targetGateway.submitInbound<TInput, TOutput>(request);

      this.transitLog.push({
        id: request.id,
        timestamp: new Date().toISOString(),
        sourceCompanyId,
        targetCompanyId,
        action: request.action,
        requestSignature: request.signature,
        responseSignature: response.signature,
        success: response.success,
        error: response.error,
      });

      return response;
    } catch (err: any) {
      this.transitLog.push({
        id: request.id,
        timestamp: new Date().toISOString(),
        sourceCompanyId,
        targetCompanyId,
        action: request.action,
        requestSignature: request.signature,
        success: false,
        error: err?.message ?? String(err),
      });
      throw err;
    }
  }

  /**
   * Convenience helper to send a message directly from source to target.
   */
  public async send<TInput = unknown, TOutput = unknown>(
    sourceCompanyId: string,
    targetCompanyId: string,
    action: string,
    payload: TInput
  ): Promise<SignedGatewayResponse<TOutput>> {
    const gateway = this.getGateway(sourceCompanyId);
    return gateway.dispatchOutbound<TInput, TOutput>(targetCompanyId, action, payload);
  }

  /**
   * Broadcasts an action from a source company to all other registered companies in the network.
   */
  public async broadcast<TInput = unknown>(
    sourceCompanyId: string,
    action: string,
    payload: TInput
  ): Promise<SignedGatewayResponse[]> {
    const peers = this.getCompanies().filter((c) => c.companyId !== sourceCompanyId);
    const results: SignedGatewayResponse[] = [];

    for (const peer of peers) {
      try {
        const res = await this.send(sourceCompanyId, peer.companyId, action, payload);
        results.push(res);
      } catch (err: any) {
        results.push({
          requestId: crypto.randomUUID(),
          sourceCompanyId: peer.companyId,
          targetCompanyId: sourceCompanyId,
          success: false,
          error: err?.message ?? String(err),
          timestamp: new Date().toISOString(),
          signature: '',
        });
      }
    }

    return results;
  }

  public getTransitLog(): readonly TransitRecord[] {
    return [...this.transitLog];
  }

  public clearTransitLog(): void {
    this.transitLog.length = 0;
  }

  public reset(): void {
    this.companies.clear();
    this.gateways.clear();
    this.transitLog.length = 0;
    this.partitions.clear();
  }
}
