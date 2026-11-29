import * as crypto from "node:crypto";
import {
  generateKeyPair,
  signPayload,
  verifySignature,
} from "../crypto/keys";
import {
  SignedGatewayRequest,
  SignedGatewayResponse,
  GatewayHandler,
} from "./types";
import {
  InvalidSignatureError,
  UnknownCompanyError,
  NetworkPartitionError,
} from "../runtime/gateway";

export interface CompanyMeshIdentity {
  companyId: string;
  name: string;
  publicKey: string;
  privateKey: string;
}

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

/**
 * Company Gateway Node in Federated Interconnect Mesh
 */
export class FederatedCompanyGateway {
  public readonly companyId: string;
  public readonly name: string;
  private readonly keyPair: { publicKey: string; privateKey: string };
  private readonly network: FederatedNetwork;
  private readonly handlers: Map<string, GatewayHandler> = new Map();

  constructor(company: CompanyMeshIdentity, network: FederatedNetwork) {
    this.companyId = company.companyId;
    this.name = company.name;
    this.keyPair = { publicKey: company.publicKey, privateKey: company.privateKey };
    this.network = network;
  }

  public getPublicKey(): string {
    return this.keyPair.publicKey;
  }

  public registerHandler<TInput = unknown, TOutput = unknown>(
    action: string,
    handler: GatewayHandler<TInput, TOutput>
  ): this {
    this.handlers.set(action, handler);
    return this;
  }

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

    return this.network.route<TInput, TOutput>(signedRequest);
  }

  public async submitInbound<TInput = unknown, TOutput = unknown>(
    request: SignedGatewayRequest<TInput>
  ): Promise<SignedGatewayResponse<TOutput>> {
    const sender = this.network.getCompany(request.sourceCompanyId);
    if (!sender) {
      throw new UnknownCompanyError(request.sourceCompanyId);
    }

    const { signature, nonce: _n, ...unsignedReq } = request;
    const isAuthentic = verifySignature(unsignedReq, signature, sender.publicKey);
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
 * Federated Interconnect Network Mesh (Part B)
 */
export class FederatedNetwork {
  private readonly companies: Map<string, CompanyMeshIdentity> = new Map();
  private readonly gateways: Map<string, FederatedCompanyGateway> = new Map();
  private readonly transitLog: TransitRecord[] = [];
  private readonly partitions: Set<string> = new Set();

  public registerCompany(companyId: string, name?: string): CompanyMeshIdentity {
    const keyPair = generateKeyPair();
    const identity: CompanyMeshIdentity = {
      companyId,
      name: name ?? `Company-${companyId}`,
      publicKey: keyPair.publicKey,
      privateKey: keyPair.privateKey,
    };

    this.companies.set(companyId, identity);
    const gateway = new FederatedCompanyGateway(identity, this);
    this.gateways.set(companyId, gateway);

    return identity;
  }

  public listPublicCompanies(): Array<{ id: string; name: string; publicKey: string }> {
    return Array.from(this.companies.values(), ({ companyId, name, publicKey }) => ({ id: companyId, name, publicKey }));
  }

  public getCompany(companyId: string): CompanyMeshIdentity | undefined {
    return this.companies.get(companyId);
  }

  public getGateway(companyId: string): FederatedCompanyGateway {
    const gateway = this.gateways.get(companyId);
    if (!gateway) {
      throw new UnknownCompanyError(companyId);
    }
    return gateway;
  }

  public partition(companyA: string, companyB: string): void {
    this.partitions.add(`${companyA}<->${companyB}`);
    this.partitions.add(`${companyB}<->${companyA}`);
  }

  public heal(companyA?: string, companyB?: string): void {
    if (companyA && companyB) {
      this.partitions.delete(`${companyA}<->${companyB}`);
      this.partitions.delete(`${companyB}<->${companyA}`);
    } else {
      this.partitions.clear();
    }
  }

  public async route<TInput = unknown, TOutput = unknown>(
    request: SignedGatewayRequest<TInput>
  ): Promise<SignedGatewayResponse<TOutput>> {
    const { sourceCompanyId, targetCompanyId } = request;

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
  }

  public async send<TInput = unknown, TOutput = unknown>(
    sourceCompanyId: string,
    targetCompanyId: string,
    action: string,
    payload: TInput
  ): Promise<SignedGatewayResponse<TOutput>> {
    const gateway = this.getGateway(sourceCompanyId);
    return gateway.dispatchOutbound<TInput, TOutput>(targetCompanyId, action, payload);
  }

  public getTransitLog(): readonly TransitRecord[] {
    return [...this.transitLog];
  }
}
