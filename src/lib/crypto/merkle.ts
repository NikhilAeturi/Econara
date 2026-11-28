import { createHash } from "node:crypto";
import { hashCanonical } from "./hasher";

/**
 * Audit path sibling step with hash and direction relative to current node.
 */
export interface MerkleSibling {
  hash: string;
  position: "left" | "right";
}

/**
 * Cryptographic inclusion proof for a leaf in a Merkle tree.
 */
export interface MerkleProof {
  leaf: string;
  root: string;
  index: number;
  path: MerkleSibling[];
  siblings?: MerkleSibling[]; // Alias of path for ergonomic compatibility
}

/**
 * Options for configuring Merkle tree construction.
 */
export interface MerkleTreeOptions {
  /**
   * If true, forces elements that are 64-character hex strings to be re-hashed
   * instead of treating them as pre-computed leaf hashes. Default: false.
   */
  forceHash?: boolean;
}

/**
 * Binary Merkle Tree built from scratch using SHA-256.
 *
 * Implements leaf hashing, interior node hashing, balanced odd-leaf duplication,
 * inclusion proof extraction, and standalone proof verification.
 */
export class MerkleTree {
  private readonly leaves: string[];
  private readonly layers: string[][];

  constructor(elements: unknown[] = [], options: MerkleTreeOptions = {}) {
    this.leaves = elements.map((el) => {
      if (!options.forceHash && typeof el === "string" && /^[0-9a-fA-F]{64}$/.test(el)) {
        return el.toLowerCase();
      }
      return hashCanonical(el);
    });

    this.layers = this.buildTree(this.leaves);
  }

  /**
   * Internal SHA-256 helper operating on UTF-8 strings.
   */
  private static sha256(data: string): string {
    return createHash("sha256").update(data, "utf8").digest("hex");
  }

  /**
   * Hashes two child nodes together: SHA256(left + right).
   */
  private static hashPair(left: string, right: string): string {
    return MerkleTree.sha256(left + right);
  }

  /**
   * Builds the full layered tree bottom-up.
   * If any layer has an odd count of nodes (> 1), the last node is duplicated.
   */
  private buildTree(leaves: string[]): string[][] {
    if (leaves.length === 0) {
      return [[]];
    }

    const layers: string[][] = [leaves];
    let currentLayer = leaves;

    while (currentLayer.length > 1) {
      const nextLayer: string[] = [];
      const len = currentLayer.length;
      const isOdd = len % 2 === 1;
      const paddedLength = isOdd ? len + 1 : len;

      for (let i = 0; i < paddedLength; i += 2) {
        const left = currentLayer[i];
        const right = i + 1 < len ? currentLayer[i + 1] : currentLayer[i];
        nextLayer.push(MerkleTree.hashPair(left, right));
      }

      layers.push(nextLayer);
      currentLayer = nextLayer;
    }

    return layers;
  }

  /**
   * Returns the 64-character hex Merkle root, or empty string if tree is empty.
   */
  public getRoot(): string {
    if (this.leaves.length === 0) {
      return "";
    }
    const topLayer = this.layers[this.layers.length - 1];
    return topLayer.length > 0 ? topLayer[0] : "";
  }

  /**
   * Extracts an inclusion proof for the leaf at the given index.
   */
  public getProof(index: number): MerkleProof {
    if (this.leaves.length === 0) {
      throw new RangeError("Cannot generate proof from an empty Merkle tree.");
    }
    if (index < 0 || index >= this.leaves.length) {
      throw new RangeError(
        `Index ${index} out of bounds for Merkle tree with ${this.leaves.length} leaves.`
      );
    }

    const path: MerkleSibling[] = [];
    let currentIdx = index;

    for (let l = 0; l < this.layers.length - 1; l++) {
      const layer = this.layers[l];
      const isRight = currentIdx % 2 === 1;
      let siblingHash: string;
      let position: "left" | "right";

      if (isRight) {
        siblingHash = layer[currentIdx - 1];
        position = "left";
      } else {
        if (currentIdx + 1 < layer.length) {
          siblingHash = layer[currentIdx + 1];
        } else {
          // Odd layer count: last node was duplicated with itself
          siblingHash = layer[currentIdx];
        }
        position = "right";
      }

      path.push({ hash: siblingHash, position });
      currentIdx = Math.floor(currentIdx / 2);
    }

    const root = this.getRoot();
    return {
      leaf: this.leaves[index],
      root,
      index,
      path,
      siblings: path,
    };
  }

  /**
   * Standalone, stateless verification of a Merkle inclusion proof.
   */
  public static verifyProof(proof: MerkleProof, root: string): boolean {
    if (!proof || !root || !proof.leaf || !Array.isArray(proof.path)) {
      return false;
    }
    if (proof.root && proof.root.toLowerCase() !== root.toLowerCase()) {
      return false;
    }

    let currentHash = proof.leaf.toLowerCase();

    for (const step of proof.path) {
      if (!step || !step.hash) return false;
      const stepHash = step.hash.toLowerCase();

      if (step.position === "left") {
        currentHash = MerkleTree.hashPair(stepHash, currentHash);
      } else if (step.position === "right") {
        currentHash = MerkleTree.hashPair(currentHash, stepHash);
      } else {
        return false;
      }
    }

    return currentHash.toLowerCase() === root.toLowerCase();
  }

  /**
   * Returns a copy of the leaf hashes.
   */
  public getLeaves(): readonly string[] {
    return Object.freeze([...this.leaves]);
  }

  /**
   * Returns all layers of the Merkle tree from leaves to root.
   */
  public getLayers(): readonly (readonly string[])[] {
    return Object.freeze(this.layers.map((l) => Object.freeze([...l])));
  }

  /**
   * Number of leaves in the tree.
   */
  public get size(): number {
    return this.leaves.length;
  }

  /**
   * True if tree contains zero leaves.
   */
  public get isEmpty(): boolean {
    return this.leaves.length === 0;
  }
}
