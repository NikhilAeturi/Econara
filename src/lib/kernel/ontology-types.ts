/**
 * Dynamic Ontology Engine Type Definitions (The Palantir Principle)
 * 
 * Enables arbitrary dynamic domain entities, units, dimensions, and capacity
 * limits to be registered at runtime without hardcoded schemas or static tables.
 */

export type Dimension =
  | "currency"
  | "time"
  | "compute"
  | "volume"
  | "mass"
  | "count"
  | "energy"
  | "custom";

export interface UnitDefinition {
  /** Short unique symbol, e.g. "USD", "GPU_HR", "TEU", "MWh" */
  symbol: string;
  /** Human-readable unit name, e.g. "US Dollar", "H100 GPU Hour", "Twenty-foot Equivalent Unit" */
  name: string;
  /** Physical or abstract dimension */
  dimension: Dimension;
  /** If false, capacities using this unit must be discrete integers */
  isFractional: boolean;
  /** Maximum decimal precision if fractional */
  precision?: number;
  /** Arbitrary domain metadata */
  metadata?: Record<string, unknown>;
}

export interface ResourceTypeDefinition {
  /** Unique type identifier, e.g. "accelerated_compute_cluster", "freight_vessel_capacity" */
  type: string;
  /** Human-readable name */
  name: string;
  /** Description of the resource type */
  description?: string;
  /** Unit symbols permitted for this resource type */
  allowedUnits: string[];
  /** Default unit symbol */
  defaultUnit: string;
  /** Arbitrary domain metadata */
  metadata?: Record<string, unknown>;
}

export interface DynamicResourceDefinition {
  /** Unique resource identifier */
  id: string;
  /** Human-readable resource name */
  name: string;
  /** Registered resource type identifier */
  type: string;
  /** Registered unit symbol */
  unit: string;
  /** Total capacity */
  totalCapacity: number;
  /** Available capacity (defaults to totalCapacity if omitted) */
  availableCapacity?: number;
  /** Reserved capacity (defaults to 0 if omitted) */
  reservedCapacity?: number;
  /** Arbitrary domain metadata */
  metadata?: Record<string, unknown>;
}

export interface DynamicInvariant {
  name: string;
  description?: string;
  validate: (resource: any, ctx?: Record<string, unknown>) => boolean | Promise<boolean>;
  errorMessage?: string;
}
