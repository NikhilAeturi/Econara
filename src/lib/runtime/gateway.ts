import { randomUUID } from "node:crypto";
import {
  KeyPair,
  generateKeyPair,
  signPayload,
  verifySignature,
} from "../crypto/keys";
import { EconaraDomainError } from "../kernel/errors";
import {
  SignedGatewayRequest,
  SignedGatewayResponse,
  GatewayHandler,
} from "../kernel/types";

export class GatewaySecurityError extends EconaraDomainError {
  constructor(
    message: string,
    code = "ERR_GATEWAY_SECURITY",
    details: Record<string, unknown> = {}
  ) {
    super(message, code, details);
    this.name = "GatewaySecurityError";
  }
}

export class InvalidSignatureError extends GatewaySecurityError {
  constructor(details: string) {
    super(
      `Cryptographic signature verification failed: ${details}`,
      "ERR_INVALID_SIGNATURE",
      { details }
    );
    this.name = "InvalidSignatureError";
  }
}

export class UnknownCompanyError extends GatewaySecurityError {
  constructor(companyId: string) {
    super(
      `Company '${companyId}' is not registered in the network harness`,
      "ERR_UNKNOWN_COMPANY",
      { companyId }
    );
    this.name = "UnknownCompanyError";
  }
}

export class NetworkPartitionError extends GatewaySecurityError {
  constructor(source: string, target: string) {
    super(
      `Network partition: unable to route message from '${source}' to '${target}'`,
      "ERR_NETWORK_PARTITION",
      { source, target }
    );
    this.name = "NetworkPartitionError";
  }
}

export class CompanyGateway {
  public readonly companyId: string;
  public readonly name: string;
  private readonly keyPair: KeyPair;
  private readonly handlers = new Map<string, GatewayHandler>();
  private readonly peers = new Map<
    string,
    { companyId: string; publicKey: string }
  >();

  constructor(
    companyId: string,
    options?: { keyPair?: KeyPair; name?: string }
  ) {
    this.companyId = companyId;
    this.name = options?.name || companyId;
    this.keyPair = options?.keyPair || generateKeyPair();
  }

  public getPublicKey(): string {
    return this.keyPair.publicKey;
  }

  public registerPeer(companyId: string, publicKey: string): void {
    this.peers.set(companyId, { companyId, publicKey });
  }

  public getPeer(companyId: string): { companyId: string; publicKey: string } | undefined {
    return this.peers.get(companyId);
  }

  public registerHandler<TInput = unknown, TOutput = unknown>(
    action: string,
    handler: GatewayHandler<TInput, TOutput>
  ): this {
    this.handlers.set(action, handler);
    return this;
  }

  public unregisterHandler(action: string): boolean {
    return this.handlers.delete(action);
  }

  public async submitInbound<TInput = unknown, TOutput = unknown>(
    request: SignedGatewayRequest<TInput>
  ): Promise<SignedGatewayResponse<TOutput>> {
    // 1. Tenant Isolation: Ensure request is addressed to this gateway
    if (request.targetCompanyId !== this.companyId) {
      throw new UnknownCompanyError(request.targetCompanyId);
    }

    // 2. Validate Source Company Authenticity
    const peer = this.peers.get(request.sourceCompanyId);
    if (!peer) {
      throw new UnknownCompanyError(request.sourceCompanyId);
    }

    // 3. Cryptographic Signature Verification
    const { signature, nonce: _nonce, ...unsignedBody } = request;
    const isValid = verifySignature(unsignedBody, signature, peer.publicKey);
    if (!isValid) {
      throw new InvalidSignatureError(
        `Inbound request from '${request.sourceCompanyId}' failed signature verification`
      );
    }

    // 4. Action Dispatch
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

    // 5. Construct & Sign Outgoing Response
    const timestamp = new Date().toISOString();
    const responseBody = {
      requestId: request.id,
      sourceCompanyId: this.companyId,
      targetCompanyId: request.sourceCompanyId,
      success,
      data,
      error,
      timestamp,
    };

    const respSignature = signPayload(responseBody, this.keyPair.privateKey);
    return {
      ...responseBody,
      signature: respSignature,
    };
  }

  public async dispatchOutbound<TInput = unknown, TOutput = unknown>(
    targetCompanyId: string,
    action: string,
    payload: TInput,
    router?: (
      req: SignedGatewayRequest<TInput>
    ) => Promise<SignedGatewayResponse<TOutput>>
  ): Promise<SignedGatewayResponse<TOutput>> {
    const targetPeer = this.peers.get(targetCompanyId);
    if (!targetPeer && !router) {
      throw new UnknownCompanyError(targetCompanyId);
    }

    const requestId = randomUUID();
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

    if (!router) {
      throw new Error(
        `No routing function provided for dispatch to '${targetCompanyId}'.`
      );
    }

    const response = await router(signedRequest);

    // Verify target company response signature
    if (targetPeer) {
      const { signature: respSig, ...respBody } = response;
      const isValid = verifySignature(respBody, respSig, targetPeer.publicKey);
      if (!isValid) {
        throw new InvalidSignatureError(
          `Response from '${targetCompanyId}' contains an invalid Ed25519 signature`
        );
      }
    }

    return response;
  }
}
