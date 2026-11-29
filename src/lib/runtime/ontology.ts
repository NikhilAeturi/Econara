import {
  UnitDefinition,
  ResourceTypeDefinition,
  DynamicResourceDefinition,
  Dimension,
} from "../kernel/ontology-types";
import { Resource } from "../kernel/types";
import { OntologyValidationError } from "../kernel/errors";
import { validateResourceConservation, CONSERVATION_EPSILON } from "./invariants";

/**
 * Standard enterprise units pre-seeded into the dynamic ontology substrate.
 */
const STANDARD_UNITS: UnitDefinition[] = [
  { symbol: "USD", name: "United States Dollar", dimension: "currency", isFractional: true, precision: 2 },
  { symbol: "EUR", name: "Euro", dimension: "currency", isFractional: true, precision: 2 },
  { symbol: "GBP", name: "British Pound", dimension: "currency", isFractional: true, precision: 2 },
  { symbol: "credits", name: "Generic Compute Credits", dimension: "currency", isFractional: true, precision: 4 },
  { symbol: "hours", name: "Standard Hours", dimension: "time", isFractional: true, precision: 4 },
  { symbol: "minutes", name: "Minutes", dimension: "time", isFractional: true, precision: 2 },
  { symbol: "seconds", name: "Seconds", dimension: "time", isFractional: true, precision: 3 },
  { symbol: "BERTH_HR", name: "Port Berth Hours", dimension: "time", isFractional: true, precision: 2 },
  { symbol: "GPU_HR", name: "H100 GPU Hours", dimension: "compute", isFractional: false },
  { symbol: "TFLOPS_HR", name: "TeraFLOPS Hours", dimension: "compute", isFractional: true, precision: 4 },
  { symbol: "vCPUs", name: "Virtual CPU Cores", dimension: "compute", isFractional: false },
  { symbol: "TEU", name: "Twenty-foot Equivalent Unit", dimension: "volume", isFractional: false },
  { symbol: "m3", name: "Cubic Meters", dimension: "volume", isFractional: true, precision: 3 },
  { symbol: "liters", name: "Liters", dimension: "volume", isFractional: true, precision: 2 },
  { symbol: "kg", name: "Kilograms", dimension: "mass", isFractional: true, precision: 3 },
  { symbol: "metric_tons", name: "Metric Tons", dimension: "mass", isFractional: true, precision: 3 },
  { symbol: "tons CO2e", name: "Metric Tons CO2 Equivalent", dimension: "mass", isFractional: true, precision: 4 },
  { symbol: "units", name: "Discrete Units", dimension: "count", isFractional: false },
  { symbol: "pcs", name: "Pieces", dimension: "count", isFractional: false },
  { symbol: "seats", name: "License Seats", dimension: "count", isFractional: false },
  { symbol: "MWh", name: "Megawatt Hours", dimension: "energy", isFractional: true, precision: 4 },
  { symbol: "kWh", name: "Kilowatt Hours", dimension: "energy", isFractional: true, precision: 4 },
  { symbol: "kbps", name: "Kilobits per second", dimension: "custom", isFractional: true, precision: 2 },
  { symbol: "Mbps", name: "Megabits per second", dimension: "custom", isFractional: true, precision: 2 },
];

/**
 * Standard resource types pre-seeded into the dynamic ontology substrate.
 */
const STANDARD_RESOURCE_TYPES: ResourceTypeDefinition[] = [
  {
    type: "currency",
    name: "Financial Currency / Escrow",
    description: "Fungible monetary balances and escrow reserves",
    allowedUnits: ["USD", "EUR", "GBP", "credits"],
    defaultUnit: "USD",
  },
  {
    type: "compute",
    name: "Compute Resources",
    description: "Virtual and physical compute infrastructure capacity",
    allowedUnits: ["hours", "GPU_HR", "TFLOPS_HR", "vCPUs"],
    defaultUnit: "hours",
  },
  {
    type: "inventory",
    name: "Physical and Digital Inventory",
    description: "Physical goods, commodities, and environmental credit certificates",
    allowedUnits: ["units", "pcs", "tons CO2e", "metric_tons", "kg", "liters", "m3"],
    defaultUnit: "units",
  },
  {
    type: "seats",
    name: "License & Seat Allocations",
    description: "Discrete human/agent license allocations",
    allowedUnits: ["seats", "units"],
    defaultUnit: "seats",
  },
  {
    type: "capacity",
    name: "Operational Throughput / Bandwidth",
    description: "Continuous capacity, telematics bandwidth, and transit windows",
    allowedUnits: ["kbps", "Mbps", "hours", "BERTH_HR"],
    defaultUnit: "kbps",
  },
  {
    type: "custom",
    name: "Custom Extensible Resource",
    description: "Dynamic BYOC custom domain entities",
    allowedUnits: ["*"], // Wildcard permits any registered unit
    defaultUnit: "units",
  },
];

/**
 * DynamicOntologyEngine
 * 
 * Provides runtime declaration, validation, and mathematical conservation
 * enforcement for arbitrary enterprise domain ontologies (The Palantir Principle).
 */
export class DynamicOntologyEngine {
  public readonly companyId: string;
  private units = new Map<string, UnitDefinition>();
  private resourceTypes = new Map<string, ResourceTypeDefinition>();
  private resources = new Map<string, Resource>();

  constructor(companyId: string) {
    this.companyId = companyId;

    // Seed standard units
    for (const unit of STANDARD_UNITS) {
      this.units.set(unit.symbol, { ...unit });
    }

    // Seed standard resource types
    for (const rt of STANDARD_RESOURCE_TYPES) {
      this.resourceTypes.set(rt.type, { ...rt });
    }
  }

  /**
   * Registers a custom unit definition.
   */
  public registerUnit(unit: UnitDefinition): UnitDefinition {
    if (!unit || typeof unit !== "object") {
      throw new OntologyValidationError("Unit definition must be a non-null object", [
        { path: "unit", message: "Unit definition must be an object" },
      ]);
    }

    if (!unit.symbol || typeof unit.symbol !== "string" || unit.symbol.trim().length === 0) {
      throw new OntologyValidationError("Unit symbol cannot be empty", [
        { path: "symbol", message: "Unit symbol is required and must be non-empty" },
      ]);
    }

    const symbol = unit.symbol.trim();

    if (this.units.has(symbol)) {
      throw new OntologyValidationError(`Unit symbol "${symbol}" is already registered.`, [
        { path: "symbol", message: `Duplicate unit symbol: "${symbol}"` },
      ]);
    }

    if (!unit.name || typeof unit.name !== "string" || unit.name.trim().length === 0) {
      throw new OntologyValidationError("Unit name cannot be empty", [
        { path: "name", message: "Unit name is required and must be non-empty" },
      ]);
    }

    const validDimensions: Dimension[] = [
      "currency",
      "time",
      "compute",
      "volume",
      "mass",
      "count",
      "energy",
      "custom",
    ];
    if (!validDimensions.includes(unit.dimension)) {
      throw new OntologyValidationError(`Invalid dimension "${unit.dimension}".`, [
        { path: "dimension", message: `Allowed dimensions: ${validDimensions.join(", ")}` },
      ]);
    }

    if (typeof unit.isFractional !== "boolean") {
      throw new OntologyValidationError("isFractional must be a boolean", [
        { path: "isFractional", message: "isFractional must be true or false" },
      ]);
    }

    if (!unit.isFractional && unit.precision !== undefined && unit.precision > 0) {
      throw new OntologyValidationError(
        `Discrete unit "${symbol}" cannot have precision > 0 when isFractional is false.`,
        [{ path: "precision", message: "Non-fractional discrete units must not have precision > 0" }]
      );
    }

    const cleanUnit: UnitDefinition = {
      ...unit,
      symbol,
      name: unit.name.trim(),
    };

    this.units.set(symbol, cleanUnit);
    return { ...cleanUnit };
  }

  /**
   * Registers a custom resource type definition.
   */
  public registerResourceType(typeDef: ResourceTypeDefinition): ResourceTypeDefinition {
    const clean = this.normalizeResourceType(typeDef);
    if (this.resourceTypes.has(clean.type)) {
      throw new OntologyValidationError(`Resource type "${clean.type}" is already registered.`, [
        { path: "type", message: `Duplicate resource type: "${clean.type}"` },
      ]);
    }
    this.resourceTypes.set(clean.type, clean);
    return { ...clean };
  }

  public normalizeResourceType(typeDef: ResourceTypeDefinition): ResourceTypeDefinition {
    if (!typeDef || typeof typeDef !== "object") {
      throw new OntologyValidationError("Resource type definition must be a non-null object", [
        { path: "typeDef", message: "Resource type definition must be an object" },
      ]);
    }

    if (!typeDef.type || typeof typeDef.type !== "string" || typeDef.type.trim().length === 0) {
      throw new OntologyValidationError("Resource type identifier cannot be empty", [
        { path: "type", message: "Resource type is required and must be non-empty" },
      ]);
    }

    const type = typeDef.type.trim();

    if (!typeDef.name || typeof typeDef.name !== "string" || typeDef.name.trim().length === 0) {
      throw new OntologyValidationError("Resource type name cannot be empty", [
        { path: "name", message: "Resource type name is required and must be non-empty" },
      ]);
    }

    if (!Array.isArray(typeDef.allowedUnits) || typeDef.allowedUnits.length === 0) {
      throw new OntologyValidationError(
        `Resource type "${type}" must define at least one allowed unit.`,
        [{ path: "allowedUnits", message: "allowedUnits must be a non-empty array" }]
      );
    }

    if (!typeDef.defaultUnit || typeof typeDef.defaultUnit !== "string") {
      throw new OntologyValidationError(
        `Resource type "${type}" must specify a defaultUnit.`,
        [{ path: "defaultUnit", message: "defaultUnit is required" }]
      );
    }

    // Ensure defaultUnit is in allowedUnits (or allowedUnits contains wildcard)
    if (
      !typeDef.allowedUnits.includes("*") &&
      !typeDef.allowedUnits.includes(typeDef.defaultUnit)
    ) {
      throw new OntologyValidationError(
        `defaultUnit "${typeDef.defaultUnit}" must be one of allowedUnits [${typeDef.allowedUnits.join(", ")}].`,
        [{ path: "defaultUnit", message: "defaultUnit not found in allowedUnits" }]
      );
    }

    return {
      ...typeDef,
      type,
      name: typeDef.name.trim(),
      allowedUnits: [...typeDef.allowedUnits],
    };

  }

  /**
   * Registers a dynamic resource instance and strictly enforces conservation laws.
   */
  public registerResource(def: DynamicResourceDefinition): Resource {
    if (!def || typeof def !== "object") {
      throw new OntologyValidationError("Resource definition must be a non-null object", [
        { path: "resource", message: "Resource definition must be an object" },
      ]);
    }

    if (!def.id || typeof def.id !== "string" || def.id.trim().length === 0) {
      throw new OntologyValidationError("Resource id cannot be empty", [
        { path: "id", message: "Resource id is required" },
      ]);
    }

    const id = def.id.trim();

    if (this.resources.has(id)) {
      throw new OntologyValidationError(`Resource "${id}" is already registered.`, [
        { path: "id", message: `Duplicate resource id: "${id}"` },
      ]);
    }

    if (!def.name || typeof def.name !== "string" || def.name.trim().length === 0) {
      throw new OntologyValidationError("Resource name cannot be empty", [
        { path: "name", message: "Resource name is required" },
      ]);
    }

    if (!def.type || typeof def.type !== "string") {
      throw new OntologyValidationError("Resource type cannot be empty", [
        { path: "type", message: "Resource type is required" },
      ]);
    }

    // Type must be registered
    const typeDef = this.resourceTypes.get(def.type);
    if (!typeDef) {
      throw new OntologyValidationError(`Unrecognized resource type: "${def.type}".`, [
        { path: "type", message: `Resource type "${def.type}" is not registered in the dynamic ontology` },
      ]);
    }

    if (!def.unit || typeof def.unit !== "string") {
      throw new OntologyValidationError("Resource unit cannot be empty", [
        { path: "unit", message: "Resource unit is required" },
      ]);
    }

    // Unit must be registered
    const unitDef = this.units.get(def.unit);
    if (!unitDef) {
      throw new OntologyValidationError(`Unrecognized unit: "${def.unit}".`, [
        { path: "unit", message: `Unit "${def.unit}" is not registered in the dynamic ontology` },
      ]);
    }

    // Unit must be allowed for this resource type
    if (!typeDef.allowedUnits.includes("*") && !typeDef.allowedUnits.includes(def.unit)) {
      throw new OntologyValidationError(
        `Unit "${def.unit}" is not allowed for resource type "${def.type}". Allowed: [${typeDef.allowedUnits.join(", ")}].`,
        [{ path: "unit", message: `Unit "${def.unit}" not permitted for type "${def.type}"` }]
      );
    }

    // Validate capacities: finiteness and non-negativity
    if (typeof def.totalCapacity !== "number" || !Number.isFinite(def.totalCapacity)) {
      throw new OntologyValidationError("totalCapacity must be a finite number", [
        { path: "totalCapacity", message: "totalCapacity must be a finite number" },
      ]);
    }

    if (def.totalCapacity < 0) {
      throw new OntologyValidationError("totalCapacity cannot be negative", [
        { path: "totalCapacity", message: "totalCapacity must be >= 0" },
      ]);
    }

    const availableCapacity = def.availableCapacity ?? def.totalCapacity;
    const reservedCapacity = def.reservedCapacity ?? 0;

    if (typeof availableCapacity !== "number" || !Number.isFinite(availableCapacity) || availableCapacity < 0) {
      throw new OntologyValidationError("availableCapacity must be a finite non-negative number", [
        { path: "availableCapacity", message: "availableCapacity must be >= 0" },
      ]);
    }

    if (typeof reservedCapacity !== "number" || !Number.isFinite(reservedCapacity) || reservedCapacity < 0) {
      throw new OntologyValidationError("reservedCapacity must be a finite non-negative number", [
        { path: "reservedCapacity", message: "reservedCapacity must be >= 0" },
      ]);
    }

    // Discrete unit integer check: if unit is not fractional, all capacities must be discrete integers
    if (!unitDef.isFractional) {
      if (!Number.isInteger(def.totalCapacity)) {
        throw new OntologyValidationError(
          `Unit "${unitDef.symbol}" is discrete and does not permit fractional totalCapacity: ${def.totalCapacity}`,
          [{ path: "totalCapacity", message: `Discrete unit ${unitDef.symbol} requires integer capacity` }]
        );
      }
      if (!Number.isInteger(availableCapacity)) {
        throw new OntologyValidationError(
          `Unit "${unitDef.symbol}" is discrete and does not permit fractional availableCapacity: ${availableCapacity}`,
          [{ path: "availableCapacity", message: `Discrete unit ${unitDef.symbol} requires integer capacity` }]
        );
      }
      if (!Number.isInteger(reservedCapacity)) {
        throw new OntologyValidationError(
          `Unit "${unitDef.symbol}" is discrete and does not permit fractional reservedCapacity: ${reservedCapacity}`,
          [{ path: "reservedCapacity", message: `Discrete unit ${unitDef.symbol} requires integer capacity` }]
        );
      }
    }

    const resource: Resource = {
      id,
      companyId: this.companyId,
      name: def.name.trim(),
      type: def.type as any,
      unit: def.unit,
      totalCapacity: def.totalCapacity,
      availableCapacity,
      reservedCapacity,
      updatedAt: new Date().toISOString(),
    };

    // Strictly enforce conservation law: C_tot = C_avail + C_res within 1e-9
    validateResourceConservation(resource, id);

    this.resources.set(id, { ...resource });
    return { ...resource };
  }

  /**
   * Validates an existing resource against registered ontology rules and conservation laws.
   */
  public validateResource(res: Resource): void {
    if (!res || typeof res !== "object") {
      throw new OntologyValidationError("Resource must be a non-null object", [
        { path: "resource", message: "Resource must be an object" },
      ]);
    }

    const unitDef = this.units.get(res.unit);
    if (!unitDef) {
      throw new OntologyValidationError(`Resource "${res.id}" uses unregistered unit "${res.unit}".`, [
        { path: "unit", message: `Unit "${res.unit}" not registered` },
      ]);
    }

    if (!unitDef.isFractional) {
      if (
        !Number.isInteger(res.totalCapacity) ||
        !Number.isInteger(res.availableCapacity) ||
        !Number.isInteger(res.reservedCapacity)
      ) {
        throw new OntologyValidationError(
          `Resource "${res.id}" uses discrete unit "${res.unit}" but has fractional capacities.`,
          [{ path: "capacities", message: `Discrete unit ${res.unit} requires integer values` }]
        );
      }
    }

    // Enforce conservation law
    validateResourceConservation(res, res.id);
  }

  // ── Query Methods ──

  public getUnit(symbol: string): UnitDefinition | undefined {
    const u = this.units.get(symbol);
    return u ? { ...u } : undefined;
  }

  public listUnits(): UnitDefinition[] {
    return Array.from(this.units.values()).map((u) => ({ ...u }));
  }

  public getResourceType(type: string): ResourceTypeDefinition | undefined {
    const rt = this.resourceTypes.get(type);
    return rt ? { ...rt } : undefined;
  }

  public listResourceTypes(): ResourceTypeDefinition[] {
    return Array.from(this.resourceTypes.values()).map((rt) => ({ ...rt }));
  }

  public getResource(id: string): Resource | undefined {
    const r = this.resources.get(id);
    return r ? { ...r } : undefined;
  }

  public listResources(): Resource[] {
    return Array.from(this.resources.values()).map((r) => ({ ...r }));
  }
}
