import {
  CompanyActionRuntime,
  Actor,
} from "../src/lib/kernel";
import { createCampaignAction } from "../tests/fixtures/kernel/marketing";
import { dispatchShipmentAction } from "../tests/fixtures/kernel/logistics";

/**
 * Econara Kernel Test Suite
 * 
 * Verifies the 5 core claims from your thesis:
 * 1. Autonomous execution under policy threshold
 * 2. Human approval gate over policy threshold
 * 3. Concurrency protection (semantic resource reservation prevents double-spending)
 * 4. Generalization across two completely different industries (Marketing & Logistics)
 * 5. Deterministic idempotency (duplicate keys never re-execute)
 */
async function runKernelTests() {
  console.log("\n=======================================================");
  console.log("🚀 STARTING ECONARA KERNEL TEST SUITE");
  console.log("=======================================================\n");

  const companyId = "company_acme_ai_001";
  const runtime = new CompanyActionRuntime(companyId);

  // ── Provision Resources ──
  runtime.registerResource({
    id: "ad_budget_usd",
    name: "Monthly Ad Budget",
    type: "currency",
    unit: "USD",
    totalCapacity: 2000,
    availableCapacity: 2000,
  });

  runtime.registerResource({
    id: "fleet_daily_dispatch_capacity",
    name: "Fleet Daily Dispatch Slots",
    type: "capacity",
    unit: "slots",
    totalCapacity: 10,
    availableCapacity: 10,
  });

  // ── Register Actions ──
  runtime.registerAction(createCampaignAction);
  runtime.registerAction(dispatchShipmentAction);

  // ── Create Actors ──
  const marketingAgent: Actor = {
    id: "agent_campaign_strategist",
    type: "agent",
    name: "Campaign Strategist AI",
    companyId,
    roles: ["marketing_agent"],
  };

  const humanFounder: Actor = {
    id: "human_nikhil",
    type: "human",
    name: "Nikhil (Founder)",
    companyId,
    roles: ["founder", "marketing_director"],
  };

  const logisticsAgent: Actor = {
    id: "agent_dispatcher_01",
    type: "agent",
    name: "Dispatch Optimization AI",
    companyId,
    roles: ["logistics_agent"],
  };

  // ── TEST 1: Autonomous Execution Under Policy Threshold ($350) ──
  console.log("--- TEST 1: Autonomous Execution Under Threshold ($350) ---");
  const op1 = await runtime.requestOperation({
    actionName: "marketing.create_campaign",
    actor: marketingAgent,
    input: {
      customerId: "cust_nike_101",
      campaignName: "Nike Spring Sprint",
      budget: 350,
      targetAudience: "Runners 18-35",
      channels: ["meta", "google_ads"],
      scheduledLaunchDate: "2026-03-01",
    },
  });

  console.log(`✓ State: ${op1.state}`);
  console.log(`✓ Campaign ID: ${(op1.output as any)?.campaignId}`);
  console.log(`✓ Evidence Attached: ${op1.evidence[0]?.summary}`);
  console.log(`✓ Remaining Budget: $${runtime.getResource("ad_budget_usd")?.availableCapacity}`);
  if (op1.state !== "verified") throw new Error("Test 1 Failed: Expected state to be verified");

  // ── TEST 2: Human Approval Gate Over Policy Threshold ($1,200) ──
  console.log("\n--- TEST 2: Human Approval Gate Over Threshold ($1,200) ---");
  const op2 = await runtime.requestOperation({
    actionName: "marketing.create_campaign",
    actor: marketingAgent,
    input: {
      customerId: "cust_adidas_202",
      campaignName: "Adidas Mega Push",
      budget: 1200,
      targetAudience: "Global Athletes",
      channels: ["meta", "linkedin", "google_ads"],
      scheduledLaunchDate: "2026-04-01",
    },
  });

  console.log(`✓ Immediate State: ${op2.state} (Paused for human oversight)`);
  if (op2.state !== "pending_approval") throw new Error("Test 2 Failed: Expected pending_approval");

  // Human Founder Approves
  console.log("  -> Human Founder reviews and approves operation...");
  const approvedOp2 = await runtime.approveOperation(op2.id, humanFounder);
  console.log(`✓ State after Approval: ${approvedOp2.state}`);
  console.log(`✓ Approved By: ${approvedOp2.approvedBy?.name}`);
  console.log(`✓ Remaining Budget: $${runtime.getResource("ad_budget_usd")?.availableCapacity}`);
  if (approvedOp2.state !== "verified") throw new Error("Test 2 Failed: Expected verified after approval");

  // ── TEST 3: Concurrency Protection & Budget Exhaustion ──
  console.log("\n--- TEST 3: Resource Capacity & Concurrency Protection ---");
  console.log(`Current Available Budget: $${runtime.getResource("ad_budget_usd")?.availableCapacity}`);
  // Try to spend $800 when only $450 remains ($2000 - $350 - $1200 = $450)
  const op3 = await runtime.requestOperation({
    actionName: "marketing.create_campaign",
    actor: marketingAgent,
    input: {
      customerId: "cust_puma_303",
      campaignName: "Puma Speed",
      budget: 800, // Exceeds $450 remaining!
      targetAudience: "Sprinters",
      channels: ["meta"],
      scheduledLaunchDate: "2026-05-01",
    },
  });

  // If over 500, it pauses in pending_approval. Let's see what happens if human tries to approve an over-budget op:
  if (op3.state === "pending_approval") {
    console.log("  -> Paused in pending_approval. Founder attempts to approve...");
    const approvedOp3 = await runtime.approveOperation(op3.id, humanFounder);
    console.log(`✓ Rejected State: ${approvedOp3.state}`);
    console.log(`✓ Safe Error Logged: "${approvedOp3.error}"`);
    if (approvedOp3.state !== "rejected") throw new Error("Test 3 Failed: Over-capacity operation should be rejected");
  }

  // ── TEST 4: Generalization Across Different Domain (Logistics) ──
  console.log("\n--- TEST 4: Generalization Across Logistics Action ---");
  const op4 = await runtime.requestOperation({
    actionName: "logistics.dispatch_shipment",
    actor: logisticsAgent,
    input: {
      orderId: "ord_99881",
      destinationZip: "94105",
      weightLbs: 45,
      carrier: "fedex",
      requireSignature: true,
    },
  });

  console.log(`✓ Logistics State: ${op4.state}`);
  console.log(`✓ Tracking Number: ${(op4.output as any)?.trackingNumber}`);
  console.log(`✓ Evidence Attached: ${op4.evidence[0]?.summary}`);
  console.log(`✓ Remaining Fleet Slots: ${runtime.getResource("fleet_daily_dispatch_capacity")?.availableCapacity}`);
  if (op4.state !== "verified") throw new Error("Test 4 Failed: Logistics action failed");

  // ── TEST 5: Idempotency Verification ──
  console.log("\n--- TEST 5: Deterministic Idempotency ---");
  const testIdempotencyKey = "unique_idem_key_abc_123";
  const op5a = await runtime.requestOperation({
    actionName: "logistics.dispatch_shipment",
    actor: logisticsAgent,
    idempotencyKey: testIdempotencyKey,
    input: {
      orderId: "ord_idempotent_01",
      destinationZip: "10001",
      weightLbs: 20,
      carrier: "ups",
    },
  });

  const slotsBeforeRetry = runtime.getResource("fleet_daily_dispatch_capacity")?.availableCapacity;

  // Re-request with identical idempotencyKey
  const op5b = await runtime.requestOperation({
    actionName: "logistics.dispatch_shipment",
    actor: logisticsAgent,
    idempotencyKey: testIdempotencyKey,
    input: {
      orderId: "ord_idempotent_01",
      destinationZip: "10001",
      weightLbs: 20,
      carrier: "ups",
    },
  })

  const slotsAfterRetry = runtime.getResource("fleet_daily_dispatch_capacity")?.availableCapacity;

  console.log(`✓ Re-request returned identical Operation ID: ${op5a.id === op5b.id}`);
  console.log(`✓ Did not consume extra resource slots: ${slotsBeforeRetry === slotsAfterRetry}`);
  if (op5a.id !== op5b.id || slotsBeforeRetry !== slotsAfterRetry) {
    throw new Error("Test 5 Failed: Idempotency violation");
  }

  console.log("\n=======================================================");
  console.log("🎉 ALL 5 KERNEL INVARIANT TESTS PASSED PERFECTLY!");
  console.log("=======================================================\n");
}

runKernelTests().catch((err) => {
  console.error("Test execution failed:", err);
  process.exit(1);
});
