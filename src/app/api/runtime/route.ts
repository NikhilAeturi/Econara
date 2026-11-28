import { NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import { Actor, Resource } from "@/lib/kernel/types";
import { validateResourceConservation } from "@/lib/runtime/invariants";

export async function GET(request: Request) {
  try {
    const { searchParams } = new URL(request.url);
    const section = searchParams.get("section") || "all";
    const companyId = searchParams.get("companyId") || searchParams.get("tenantId") || runtimeService.companyId;

    if (section === "tenants") {
      const tenants = runtimeService.listTenants();
      return NextResponse.json({ success: true, count: tenants.length, tenants });
    }

    const tenantRuntime = runtimeService.getRuntime(companyId);

    if (section === "hierarchy") {
      const workspaces = tenantRuntime.hierarchy.listWorkspaces();
      const projects = tenantRuntime.hierarchy.listProjects();
      return NextResponse.json({ success: true, workspaces, projects });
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
        ledgerEntries,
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

    if (section === "network") {
      return NextResponse.json({ peers });
    }

    // Default: Comprehensive Executive Overview
    const vitalSigns = await tenantRuntime.analytics.getExecutiveVitalSigns(companyId);

    return NextResponse.json({
      companyId,
      companyName: companyId === runtimeService.companyId ? runtimeService.companyName : companyId,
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
    const companyId = body.companyId || body.tenantId || runtimeService.companyId;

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
            newRuntime.ontology.registerUnit(u);
          }
        }
        if (ontology.resourceTypes) {
          for (const rt of ontology.resourceTypes) {
            newRuntime.ontology.registerResourceType(rt);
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
      const tenantRuntime = runtimeService.getRuntime(companyId);
      const { units, resourceTypes, resources } = body;

      const registeredUnits = [];
      if (Array.isArray(units)) {
        for (const u of units) {
          registeredUnits.push(tenantRuntime.ontology.registerUnit(u));
        }
      }

      const registeredTypes = [];
      if (Array.isArray(resourceTypes)) {
        for (const rt of resourceTypes) {
          registeredTypes.push(tenantRuntime.ontology.registerResourceType(rt));
        }
      }

      const registeredResources = [];
      if (Array.isArray(resources)) {
        for (const resDef of resources) {
          registeredResources.push(tenantRuntime.registerDynamicResource(resDef));
        }
      }

      return NextResponse.json({
        success: true,
        units: registeredUnits,
        resourceTypes: registeredTypes,
        resources: registeredResources,
      });
    }

    // ── 3. Resource Funding with Conservation Invariant Check ──
    if (action === "fund_resource") {
      const tenantRuntime = runtimeService.getRuntime(companyId);
      const { resourceId, amount } = body;
      const numAmount = Number(amount);

      if (!resourceId || isNaN(numAmount) || numAmount <= 0) {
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

      // Verify mathematical conservation law: C_tot = C_avail + C_res
      validateResourceConservation(
        {
          totalCapacity: updatedTotal,
          availableCapacity: updatedAvail,
          reservedCapacity: existing.reservedCapacity,
        },
        resourceId
      );

      // Mutate WorldModel resource state
      existing.totalCapacity = updatedTotal;
      existing.availableCapacity = updatedAvail;

      tenantRuntime.ledger.append("RESOURCE_FUNDED", {
        resourceId,
        amountAdded: numAmount,
        newTotalCapacity: updatedTotal,
        newAvailableCapacity: updatedAvail,
        timestamp: new Date().toISOString(),
      });

      return NextResponse.json({
        success: true,
        resource: existing,
      });
    }

    // ── 4. Executive Vital Signs ──
    if (action === "vital_signs") {
      const tenantRuntime = runtimeService.getRuntime(companyId);
      const vitalSigns = await tenantRuntime.analytics.getExecutiveVitalSigns(companyId);
      return NextResponse.json({ success: true, vitalSigns });
    }

    // ── 5. Human-In-The-Loop Governance Approvals ──
    if (action === "approve" || action === "reject") {
      const tenantRuntime = runtimeService.getRuntime(companyId);
      const { approvalId, approverName, approverRoles, reason } = body;
      const approverActor: Actor = {
        id: "human-approver-001",
        type: "human",
        name: approverName || "Alex R. (Compliance & Finance Director)",
        companyId,
        roles: approverRoles || ["finance_director", "compliance_officer", "board_member"],
      };

      if (action === "approve") {
        const result = await tenantRuntime.approveOperation(approvalId, approverActor);
        return NextResponse.json({ success: true, result });
      } else {
        const result = await tenantRuntime.rejectOperation(
          approvalId,
          approverActor,
          reason || "Rejected by reviewer"
        );
        return NextResponse.json({ success: true, result });
      }
    }

    // ── 6. Interactive Capability Invocation ──
    if (action === "invoke") {
      const tenantRuntime = runtimeService.getRuntime(companyId);
      const { actionName, input, actor } = body;
      const caller: Actor = actor || {
        id: "ui-user-001",
        type: "agent",
        name: "Interactive Operator Agent",
        companyId,
        roles: ["telematics_daemon", "logistics_officer", "settlement_agent", "marketing_agent", "growth_lead", "worker"],
      };

      const record = await tenantRuntime.requestOperation({
        actionName,
        actor: caller,
        input,
        idempotencyKey: `exec-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      });
      return NextResponse.json({ success: true, record });
    }

    // ── 7. Workspace Creation ──
    if (action === "create_workspace") {
      const { name, description, slug } = body;
      if (!name || typeof name !== "string" || !name.trim()) {
        return NextResponse.json(
          { success: false, error: "Workspace name is required." },
          { status: 400 }
        );
      }
      const workspace = runtimeService.createWorkspace(
        {
          name: name.trim(),
          slug: slug?.trim() || undefined,
          description: description?.trim() || undefined,
        },
        companyId
      );
      return NextResponse.json({ success: true, workspace }, { status: 201 });
    }

    return NextResponse.json({ error: `Unknown action '${action}'` }, { status: 400 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || String(err) },
      { status: 400 }
    );
  }
}
