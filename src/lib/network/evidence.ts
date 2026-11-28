import { randomUUID } from "node:crypto";
import { hashCanonical } from "../crypto/hasher";
import { signPayload, verifySignature } from "../crypto/keys";
import { MerkleTree } from "../crypto/merkle";
import { CanonicalEvidenceRecord, MerkleProof } from "./types";

/**
 * Evidence & Merkle Proof Verifier
 * 
 * Verifies canonical evidence records, SHA-256 canonical hashing,
 * binary Merkle tree aggregations, inclusion proofs, and cryptographic signatures.
 */
export class EvidenceVerifier {
  /**
   * Creates a canonical evidence record with deterministic hash.
   */
  public static createEvidence(params: {
    operationId: string;
    type: string;
    summary: string;
    payload: Record<string, unknown>;
    verifiedBy: string;
    privateKey?: string;
    signerPublicKey?: string;
  }): CanonicalEvidenceRecord {
    const id = `ev-${randomUUID()}`;
    const timestamp = new Date().toISOString();
    const hash = hashCanonical(params.payload);

    let signature: string | undefined;
    if (params.privateKey) {
      signature = signPayload({ id, operationId: params.operationId, hash, timestamp }, params.privateKey);
    }

    return {
      id,
      operationId: params.operationId,
      type: params.type,
      summary: params.summary,
      hash,
      canonicalHash: hash,
      payload: params.payload,
      verifiedBy: params.verifiedBy,
      timestamp,
      signature,
      signerPublicKey: params.signerPublicKey,
    };
  }

  /**
   * Builds a Binary Merkle Tree from an array of evidence records.
   */
  public static buildTree(records: CanonicalEvidenceRecord[]): MerkleTree {
    const hashes = records.map((r) => r.canonicalHash ?? r.hash);
    return new MerkleTree(hashes);
  }

  /**
   * Verifies an inclusion proof against the known root.
   */
  public static verifyProof(proof: any, root?: string): boolean {
    const targetRoot = root ?? proof.root;
    return MerkleTree.verifyProof(proof, targetRoot);
  }

  /**
   * Verifies an Ed25519 digital signature over an evidence record.
   */
  public static verifySignature(record: CanonicalEvidenceRecord): boolean {
    if (!record.signature || !record.signerPublicKey) {
      return false;
    }

    const payloadToVerify = {
      id: record.id,
      operationId: record.operationId,
      hash: record.canonicalHash ?? record.hash,
      timestamp: record.timestamp,
    };

    return verifySignature(payloadToVerify, record.signature, record.signerPublicKey);
  }
}
