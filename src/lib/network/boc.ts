import { hashCanonical } from "../crypto/hasher";
import { signPayload, verifySignature } from "../crypto/keys";
import { BilateralContractTerms, BilateralContractRecord } from "./types";
import { BOCValidationError } from "../kernel/errors";

/**
 * Bilateral Business Operation Contract (BOC) Network
 * 
 * Governs enforceable inter-enterprise contracts, cryptographic terms hashing,
 * dual-party Ed25519 signatures, and mutual verification.
 */
export class BOCNetwork {
  private readonly contracts: Map<string, BilateralContractRecord> = new Map();

  /**
   * Creates a bilateral contract proposal with canonical terms hash.
   */
  public createContract(terms: BilateralContractTerms): BilateralContractRecord {
    const contractId = terms.contractId ?? `boc-${Date.now()}`;
    const contractHash = hashCanonical({
      contractId,
      parties: terms.parties,
      terms: terms.terms,
      created: terms.created,
    });

    const record: BilateralContractRecord = {
      ...terms,
      contractId,
      contractHash,
      signatures: {},
      status: "draft",
    };

    this.contracts.set(contractId, record);
    return record;
  }

  /**
   * Signs a bilateral contract as a party (buyer or seller).
   */
  public signContract(
    contractId: string,
    party: "buyer" | "seller",
    privateKey: string,
    expectedPublicKey: string
  ): BilateralContractRecord {
    const record = this.contracts.get(contractId);
    if (!record) {
      throw new BOCValidationError(`BOC contract '${contractId}' not found`, {
        contractName: contractId,
        validationErrors: [{ message: `Contract '${contractId}' not found` }],
      });
    }

    const payload = {
      contractId: record.contractId,
      contractHash: record.contractHash,
      party,
    };

    const signature = signPayload(payload, privateKey);
    const isValid = verifySignature(payload, signature, expectedPublicKey);
    if (!isValid) {
      throw new BOCValidationError("Invalid signature produced for BOC contract", {
        contractName: contractId,
        validationErrors: [{ message: "Invalid signature produced for BOC contract" }],
      });
    }

    record.signatures[party] = signature;

    if (record.signatures.buyer && record.signatures.seller) {
      record.status = "signed";
    }

    return record;
  }

  /**
   * Retrieves a contract record by ID.
   */
  public getContract(contractId: string): BilateralContractRecord | undefined {
    return this.contracts.get(contractId);
  }
}
