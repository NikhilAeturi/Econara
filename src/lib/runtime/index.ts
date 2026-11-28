/**
 * Managed Company Runtime (Part A)
 * 
 * Production-ready AI-native company operating runtime providing:
 * - World Model & resource stock with continuous conservation laws
 * - State Footprint tracking & Optimistic Concurrency Control (arXiv:2610.03140)
 * - 5W1H Capability Registry & CapBAC trust gradient evaluation
 * - In-band Governance Engine (spending limits, SoD, HITL approval queue)
 * - Action Runtime with deterministic 10-state FSM & Cryptographic Ledger integration
 * - Company Gateway with mutual Ed25519 authentication & tenant isolation
 */

export * from "./invariants";
export * from "./state-footprint";
export * from "./world-model";
export * from "./capability-registry";
export * from "./governance";
export * from "./action-runtime";
export * from "./gateway";
export * from "./ontology";
export * from "./host-runtime";
export * from "./storage";
export * from "./rehydration";
