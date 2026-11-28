/**
 * Zero-Mock Cryptographic Test Helpers
 * 
 * Implements genuine cryptographic operations using Node.js built-in `node:crypto`:
 * - Deterministic and random Ed25519 keypair generation
 * - Canonical JSON sorting and deterministic serialization
 * - Real SHA-256 hex digest computation
 * - Ed25519 digital signature signing and verification
 * - Binary Merkle tree generation with pairwise hashing and inclusion proofs
 */

import * as crypto from 'node:crypto';

const ED25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b657004220420', 'hex');
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex');

export interface KeyPair {
  publicKey: string;
  privateKey: string;
}

export interface MerkleProofItem {
  hash: string;
  position: 'left' | 'right';
}

export interface MerkleTreeResult {
  root: string;
  leaves: string[];
  layers: string[][];
  getProof: (index: number) => MerkleProofItem[];
  getRoot: () => string;
}

/**
 * Parses an Ed25519 private key from PEM string or 32-byte hex seed/DER.
 */
export function parsePrivateKey(keyStr: string): crypto.KeyObject {
  if (typeof keyStr !== 'string') {
    throw new TypeError('Private key must be a string');
  }
  if (keyStr.includes('-----BEGIN')) {
    return crypto.createPrivateKey(keyStr);
  }
  const cleanHex = keyStr.replace(/^0x/, '').trim();
  const buf = Buffer.from(cleanHex, 'hex');
  if (buf.length === 32) {
    return crypto.createPrivateKey({
      key: Buffer.concat([ED25519_PKCS8_PREFIX, buf]),
      format: 'der',
      type: 'pkcs8',
    });
  }
  return crypto.createPrivateKey({
    key: buf,
    format: 'der',
    type: 'pkcs8',
  });
}

/**
 * Parses an Ed25519 public key from PEM string or 32-byte hex/SPKI DER.
 */
export function parsePublicKey(keyStr: string): crypto.KeyObject {
  if (typeof keyStr !== 'string') {
    throw new TypeError('Public key must be a string');
  }
  if (keyStr.includes('-----BEGIN')) {
    return crypto.createPublicKey(keyStr);
  }
  const cleanHex = keyStr.replace(/^0x/, '').trim();
  const buf = Buffer.from(cleanHex, 'hex');
  if (buf.length === 32) {
    return crypto.createPublicKey({
      key: Buffer.concat([ED25519_SPKI_PREFIX, buf]),
      format: 'der',
      type: 'spki',
    });
  }
  return crypto.createPublicKey({
    key: buf,
    format: 'der',
    type: 'spki',
  });
}

/**
 * Generates an Ed25519 keypair.
 * If a seed is provided, generates a deterministic keypair by deriving a 32-byte seed.
 * If no seed is provided, generates a fresh cryptographically secure random keypair.
 */
export function generateDeterministicKeyPair(seed?: string): KeyPair {
  if (seed !== undefined) {
    // Derive deterministic 32-byte seed via SHA-256
    const seedBytes = crypto.createHash('sha256').update(String(seed), 'utf8').digest();
    const pkcs8Key = Buffer.concat([ED25519_PKCS8_PREFIX, seedBytes]);
    const privKey = crypto.createPrivateKey({
      key: pkcs8Key,
      format: 'der',
      type: 'pkcs8',
    });
    const pubKey = crypto.createPublicKey(privKey);

    return {
      publicKey: pubKey.export({ type: 'spki', format: 'pem' }) as string,
      privateKey: privKey.export({ type: 'pkcs8', format: 'pem' }) as string,
    };
  }

  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519', {
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });

  return { publicKey, privateKey };
}

/**
 * Recursively sorts all object keys and returns a deterministic canonical JSON string.
 */
export function canonicalize(data: unknown): string {
  if (data === undefined || typeof data === 'function' || typeof data === 'symbol') {
    return '';
  }

  function sortKeys(value: unknown): unknown {
    if (value === null || typeof value !== 'object') {
      return value;
    }
    if (Array.isArray(value)) {
      return value.map(sortKeys);
    }
    const sortedObj: Record<string, unknown> = {};
    const keys = Object.keys(value as Record<string, unknown>).sort();
    for (const key of keys) {
      const val = (value as Record<string, unknown>)[key];
      if (val !== undefined && typeof val !== 'symbol' && typeof val !== 'function') {
        sortedObj[key] = sortKeys(val);
      }
    }
    return sortedObj;
  }

  return JSON.stringify(sortKeys(data));
}

/**
 * Computes genuine SHA-256 hex digest of canonicalized input.
 */
export function sha256(data: unknown): string {
  if (Buffer.isBuffer(data)) {
    return crypto.createHash('sha256').update(data).digest('hex');
  }
  const content = typeof data === 'string' ? data : canonicalize(data);
  return crypto.createHash('sha256').update(content, 'utf8').digest('hex');
}

/**
 * Generates genuine Ed25519 signature in hex against canonical payload.
 */
export function signPayload(payload: unknown, privateKey: string): string {
  const content = typeof payload === 'string' ? payload : canonicalize(payload);
  const privKeyObj = parsePrivateKey(privateKey);
  const signature = crypto.sign(null, Buffer.from(content, 'utf8'), privKeyObj);
  return signature.toString('hex');
}

/**
 * Verifies Ed25519 signature against canonical payload.
 * Returns true if valid, false otherwise without throwing on mismatch or corrupted signature.
 */
export function verifySignature(payload: unknown, signature: string, publicKey: string): boolean {
  try {
    const content = typeof payload === 'string' ? payload : canonicalize(payload);
    const pubKeyObj = parsePublicKey(publicKey);
    const sigBuf = Buffer.from(signature.replace(/^0x/, ''), 'hex');
    if (sigBuf.length !== 64) {
      return false;
    }
    return crypto.verify(null, Buffer.from(content, 'utf8'), pubKeyObj, sigBuf);
  } catch {
    return false;
  }
}

/**
 * Constructs binary Merkle tree with real SHA-256 pairwise hashes,
 * root hash calculation, and inclusion proof generation.
 */
export function buildMerkleTree(items: unknown[]): MerkleTreeResult {
  if (!items || items.length === 0) {
    const emptyRoot = sha256('');
    return {
      root: emptyRoot,
      leaves: [],
      layers: [[]],
      getProof: () => [],
      getRoot: () => emptyRoot,
    };
  }

  const leaves = items.map((item) => (typeof item === 'string' ? sha256(item) : sha256(canonicalize(item))));
  const layers: string[][] = [leaves];

  let currentLayer = leaves;
  while (currentLayer.length > 1) {
    const nextLayer: string[] = [];
    for (let i = 0; i < currentLayer.length; i += 2) {
      const left = currentLayer[i];
      const right = i + 1 < currentLayer.length ? currentLayer[i + 1] : currentLayer[i];
      nextLayer.push(sha256(left + right));
    }
    layers.push(nextLayer);
    currentLayer = nextLayer;
  }

  const root = currentLayer[0];

  function getProof(index: number): MerkleProofItem[] {
    if (index < 0 || index >= items.length) {
      throw new RangeError(`Proof index ${index} out of bounds for tree with ${items.length} items`);
    }

    const proof: MerkleProofItem[] = [];
    let idx = index;

    for (let l = 0; l < layers.length - 1; l++) {
      const layer = layers[l];
      const isRightSibling = idx % 2 === 0;
      const siblingIdx = isRightSibling ? idx + 1 : idx - 1;
      const siblingHash = siblingIdx < layer.length ? layer[siblingIdx] : layer[idx];

      proof.push({
        hash: siblingHash,
        position: isRightSibling ? 'right' : 'left',
      });

      idx = Math.floor(idx / 2);
    }

    return proof;
  }

  return {
    root,
    leaves,
    layers,
    getProof,
    getRoot: () => root,
  };
}

/**
 * Verifies Merkle inclusion proof.
 * Accepts either the raw leaf item or pre-hashed leaf hash.
 */
export function verifyMerkleProof(leaf: unknown, proof: MerkleProofItem[], root: string): boolean {
  if (!proof || !root) {
    return false;
  }

  function verifyWithInitialHash(h: string): boolean {
    let current = h;
    for (const step of proof) {
      if (step.position === 'left') {
        current = sha256(step.hash + current);
      } else {
        current = sha256(current + step.hash);
      }
    }
    return current.toLowerCase() === root.toLowerCase();
  }

  // 1. If leaf is already a 64-character hex string, test it directly
  if (typeof leaf === 'string' && /^[0-9a-fA-F]{64}$/.test(leaf)) {
    if (verifyWithInitialHash(leaf)) {
      return true;
    }
  }

  // 2. Compute SHA-256 hash of leaf (string or canonicalized object)
  const leafHash = typeof leaf === 'string' ? sha256(leaf) : sha256(canonicalize(leaf));
  return verifyWithInitialHash(leafHash);
}
