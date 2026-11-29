import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import { omitRestrictedAuditDetails } from "@/lib/crypto/ledger-redactions";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Actor, OperationRecord } from "@/lib/kernel/types";
import { OPERATOR_ACTOR_ID } from "@/lib/api/operator-session";

const createContainer = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z.string().trim().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(100).optional(),
  description: z.string().trim().max(2000).optional(),
});

function operatorActor(companyId: string): Actor {
  return { id: OPERATOR_ACTOR_ID, type: "human", name: "Instance operator", companyId, roles: ["role:admin"] };
}

function operationStatus(record: OperationRecord): number {
  if (record.state === "verified") return 200;
  if (record.state === "pending_approval") return 202;
  return 422;
}

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const section = searchParams.get("section") || "all";
    const companyId = searchParams.get("companyId") || searchParams.get("tenantId") || runtimeService.companyId;

    if (section === "tenants") {
      const tenants = runtimeService.listTenants();
      return NextResponse.json({ success: true, count: tenants.length, tenants });
    }

    const tenantRuntime = await runtimeService.ready(companyId);

    if (section === "hierarchy") {
      const workspaces = tenantRuntime.hierarchy.listWorkspaces();
      const projects = tenantRuntime.hierarchy.listProjects();
      return NextResponse.json({ success: true, companyId, companyName: tenantRuntime.profile.getProfile().legalName, workspaces, projects });
    }

    if (section === "workflows") {
      return NextResponse.json({
        workflows: tenantRuntime.workflows.listWorkflowSummaries(),
        executions: tenantRuntime.workflows.listRecentExecutions(),
      });
    }

    if (section === "policies") {
      const rules = tenantRuntime.compliance.listRules().map(({ id, name, standard, description, severity }) => ({
        id, name, standard, description, severity,
      }));
      return NextResponse.json({ rules });
    }

    if (section === "vital_signs") {
      const vitalSigns = await tenantRuntime.analytics.getExecutiveVitalSigns(companyId);
      return NextResponse.json({ success: true, vitalSigns });
    }

    const integrity = tenantRuntime.ledger.verifyIntegrity();
    const resources = tenantRuntime.worldModel.listResources();
    const operations = tenantRuntime.listOperations();
    const pendingApprovals = tenantRuntime.governance.listPending();
    const ledgerEntries = tenantRuntime.ledger.getEntries();
    const peers = runtimeService.getPeers();

    const capabilities = tenantRuntime.capabilities.listCapabilities().map((cap) => {
      const schemaReflection = tenantRuntime.capabilities.reflectSchema(cap.name);
      return {
        id: cap.name,
        name: cap.name.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()),
        rawName: cap.name,
        description: cap.description,
        version: cap.version,
        type: cap.policy.requiresHumanApproval
          ? "Agentic"
          : cap.policy.whoMayRequest?.maxAutonomousAmount
          ? "Hybrid"
          : "Deterministic",
        status: "available",
        requiredRoles: schemaReflection?.requiredRoles ?? [],
        hasReservation: schemaReflection?.hasReservation ?? false,
        hasVerify: schemaReflection?.hasVerify ?? false,
        hasCompensate: schemaReflection?.hasCompensate ?? false,
      };
    });

    if (section === "capabilities") {
      return NextResponse.json({ capabilities });
    }

    if (section === "operations") {
      return NextResponse.json({
        success: true,
        operations,
        pendingApprovals,
        ledgerEntries: ledgerEntries.map(omitRestrictedAuditDetails),
        integrity: {
          ...integrity,
          valid: integrity.isValid,
          totalEntries: ledgerEntries.length,
        },
      });
    }

    if (section === "knowledge" || section === "resources") {
      const units = tenantRuntime.ontology.listUnits();
      const resourceTypes = tenantRuntime.ontology.listResourceTypes();
      return NextResponse.json({ resources, units, resourceTypes, integrity });
    }

    if (section === "notifications") {
      const notifications = tenantRuntime.notifications.listNotifications()
        .filter((notice) => notice.resolvedActorIds.includes(OPERATOR_ACTOR_ID));
      return NextResponse.json({ notifications });
    }

    if (section === "finance") {
      return NextResponse.json({ trialBalance: tenantRuntime.financial.generateTrialBalance() });
    }

    if (section === "network") {
      return NextResponse.json({ peers });
    }

    // Default: Comprehensive Executive Overview
    const vitalSigns = await tenantRuntime.analytics.getExecutiveVitalSigns(companyId);

    return NextResponse.json({
      companyId,
      companyName: tenantRuntime.profile.getProfile().legalName,
      capabilities,
      resources,
      operations,
      pendingApprovals,
      peers,
      ledgerLength: ledgerEntries.length,
      ledgerIntegrity: integrity,
      vitalSigns,
    });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 400 }
    );
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { action } = body;
    const companyId = new URL(request.url).searchParams.get("companyId") || body.companyId || body.tenantId || runtimeService.companyId;

    // ── 1. Sovereign Tenant Onboarding ──
    if (action === "onboard_company") {
      const { newCompanyId, companyName, currencyUnit = "USD", initialResources, ontology } = body;
      const targetId = newCompanyId || `company-${Date.now()}`;

      const newRuntime = runtimeService.registerTenant(targetId, {
        name: companyName || targetId,
        currencyUnit,
      });

      // Register custom ontology if provided
      if (ontology) {
        if (ontology.units) {
          for (const u of ontology.units) {
            const unit = newRuntime.ontology.registerUnit(u);
            newRuntime.ledger.append("ONTOLOGY_UNIT_REGISTERED", { unit });
          }
        }
        if (ontology.resourceTypes) {
          for (const rt of ontology.resourceTypes) {
            const resourceType = newRuntime.ontology.registerResourceType(rt);
            newRuntime.ledger.append("ONTOLOGY_TYPE_REGISTERED", { resourceType });
          }
        }
      }

      // Register and fund initial resources
      if (Array.isArray(initialResources)) {
        for (const resDef of initialResources) {
          newRuntime.registerDynamicResource(resDef);
        }
      }

      // Append Onboarding Ledger Block
      newRuntime.ledger.append("TENANT_ONBOARDED", {
        companyId: targetId,
        companyName: companyName || targetId,
        currencyUnit,
        timestamp: new Date().toISOString(),
      });

      await runtimeService.completeProvisioning(newRuntime);
      return NextResponse.json(
        {
          success: true,
          companyId: targetId,
          companyName: companyName || targetId,
          currencyUnit,
          resources: newRuntime.worldModel.listResources(),
        },
        { status: 201 }
      );
    }

    // ── 2. Dynamic Ontology Registration ──
    if (action === "register_ontology") {
      const tenantRuntime = await runtimeService.ready(companyId);
      const { units, resourceTypes, resources } = body;
      return tenantRuntime.resourceOperations.transact(async () => {
        const registeredUnits = [];
        if (Array.isArray(units)) {
          for (const u of units) {
            const unit = tenantRuntime.ontology.registerUnit(u);
            registeredUnits.push(unit);
            tenantRuntime.ledger.append("ONTOLOGY_UNIT_REGISTERED", { unit });
          }
        }
        const registeredTypes = [];
        if (Array.isArray(resourceTypes)) {
          for (const rt of resourceTypes) {
            const resourceType = tenantRuntime.ontology.registerResourceType(rt);
            registeredTypes.push(resourceType);
            tenantRuntime.ledger.append("ONTOLOGY_TYPE_REGISTERED", { resourceType });
          }
        }
        const registeredResources = [];
        if (Array.isArray(resources)) {
          for (const resDef of resources) {
            registeredResources.push(tenantRuntime.registerDynamicResource(resDef));
          }
        }
        await tenantRuntime.ledger.flush();
        return NextResponse.json({ success: true, units: registeredUnits, resourceTypes: registeredTypes, resources: registeredResources });
      });
    }

    // ── 3. Resource Funding with Conservation Invariant Check ──
    if (action === "fund_resource") {
      const tenantRuntime = await runtimeService.ready(companyId);
      const { resourceId, amount } = body;
      const numAmount = Number(amount);

      if (!resourceId || !Number.isFinite(numAmount) || numAmount <= 0) {
        return NextResponse.json(
          { success: false, error: "Valid resourceId and positive amount are required." },
          { status: 400 }
        );
      }

      const existing = tenantRuntime.getResource(resourceId);
      if (!existing) {
        return NextResponse.json(
          { success: false, error: `Resource "${resourceId}" not found.` },
          { status: 404 }
        );
      }

      // Increase totalCapacity and availableCapacity synchronously
      const updatedTotal = existing.totalCapacity + numAmount;
      const updatedAvail = existing.availableCapacity + numAmount;

      const funded = tenantRuntime.worldModel.updateResource(resourceId, {
        totalCapacity: updatedTotal,
        availableCapacity: updatedAvail,
      });

      tenantRuntime.ledger.append("RESOURCE_FUNDED", {
        resourceId,
        amountAdded: numAmount,
        newTotalCapacity: updatedTotal,
        newAvailableCapacity: updatedAvail,
        timestamp: new Date().toISOString(),
      });

      await tenantRuntime.ledger.flush();
      return NextResponse.json({
        success: true,
        resource: funded,
      });
    }

    // ── 4. Executive Vital Signs ──
    if (action === "vital_signs") {
      const tenantRuntime = await runtimeService.ready(companyId);
      const vitalSigns = await tenantRuntime.analytics.getExecutiveVitalSigns(companyId);
      return NextResponse.json({ success: true, vitalSigns });
    }

    // ── 5. Human-In-The-Loop Governance Approvals ──
    if (action === "approve" || action === "reject") {
      const tenantRuntime = await runtimeService.ready(companyId);
      const { approvalId, reason } = body;
      if (typeof approvalId !== "string" || !approvalId.trim()) {
        return NextResponse.json({ error: "An approval ID is required." }, { status: 400 });
      }

      const request = tenantRuntime.governance.listPending().find((item) =>
        item.id === approvalId || item.operationId === approvalId
      );
      if (!request) return NextResponse.json({ error: "Pending approval not found." }, { status: 404 });
      const approverActor = operatorActor(companyId);

      if (action === "approve") {
        const result = await tenantRuntime.approveOperation(request.operationId, approverActor);
        await tenantRuntime.ledger.whenDurable();
        const status = operationStatus(result);
        return NextResponse.json({ success: status < 300, result, error: result.error }, { status });
      } else {
        const result = await tenantRuntime.rejectOperation(
          request.operationId,
          approverActor,
          reason || "Rejected by reviewer"
        );
        await tenantRuntime.ledger.whenDurable();
        return NextResponse.json({ success: true, result });
      }
    }

    // ── 6. Interactive Capability Invocation ──
    if (action === "invoke") {
      const tenantRuntime = await runtimeService.ready(companyId);
      const invocation = z.object({
        actionName: z.string().min(1).max(160),
        input: z.unknown(),
        idempotencyKey: z.string().min(1).max(160).optional(),
      }).parse(body);
      const record = await tenantRuntime.requestOperation({
        actionName: invocation.actionName,
        actor: operatorActor(companyId),
        input: invocation.input,
        idempotencyKey: invocation.idempotencyKey ?? randomUUID(),
      });
      await tenantRuntime.ledger.flush();
      const status = operationStatus(record);
      return NextResponse.json({ success: status < 300, record, error: record.error }, { status });
    }

    if (action === "create_workspace" || action === "create_project") {
      const tenant = await runtimeService.ready(companyId);
      const fields = createContainer.parse(body);
      if (action === "create_workspace") {
        const workspace = tenant.hierarchy.createWorkspace(fields);
        await tenant.ledger.flush();
        return NextResponse.json({ success: true, workspace }, { status: 201 });
      }

      const { workspaceId } = z.object({ workspaceId: z.string().min(1).max(128) }).parse(body);
      const project = tenant.hierarchy.createProject({ ...fields, workspaceId, id: `proj-${randomUUID()}` });
      await tenant.ledger.flush();
      return NextResponse.json({ success: true, project }, { status: 201 });
    }

    return NextResponse.json({ error: `Unknown action '${action}'` }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 400 }
    );
  }
}
