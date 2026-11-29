import { NextRequest, NextResponse } from "next/server";
import { runtimeService } from "@/lib/runtime-service";
import {
  createMemory,
  listMemories,
  proposeMemoriesFromRuntime,
  updateMemoryStatus,
  MemoryCategory,
  EpistemicKind,
  MemoryReviewStatus,
} from "@/lib/knowledge/institutional-memory";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const { searchParams } = new URL(request.url);
    const companyId =
      searchParams.get("companyId") ||
      request.headers.get("x-company-id") ||
      runtimeService.companyId;

    await runtimeService.ready(companyId);
    const memories = listMemories(companyId);
    return NextResponse.json({ success: true, companyId, memories });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to load institutional memory" },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const companyId =
      body.companyId || request.headers.get("x-company-id") || runtimeService.companyId;
    const tenantRuntime = await runtimeService.ready(companyId);
    const action = body.action || "create";

    if (action === "update_status") {
      const { id, reviewStatus, supersededById } = body as {
        id: string;
        reviewStatus: MemoryReviewStatus;
        supersededById?: string;
      };
      if (!id || !["proposed", "accepted", "disputed", "superseded"].includes(reviewStatus)) {
        return NextResponse.json(
          { success: false, error: "id and reviewStatus are required" },
          { status: 400 }
        );
      }
      const updated = updateMemoryStatus(companyId, id, reviewStatus, supersededById);
      if (!updated) {
        return NextResponse.json({ success: false, error: "Memory not found" }, { status: 404 });
      }
      return NextResponse.json({ success: true, memory: updated });
    }

    if (action === "propose_from_events") {
      const operations = [
        ...tenantRuntime.listOperations(),
        ...tenantRuntime.resourceOperations.list().map(({ id, status }) => ({ id, actionName: "Resource request", state: status })),
      ];
      const resources = tenantRuntime.worldModel.listResources();
      const proposed = proposeMemoriesFromRuntime({
        companyId,
        operations,
        resources,
      });
      return NextResponse.json({
        success: true,
        proposedCount: proposed.length,
        proposed,
        memories: listMemories(companyId),
      });
    }

    // Default: create a new structured memory entry
    const {
      statement,
      summary,
      category,
      epistemicKind,
      evidence,
      context,
      validity,
      relatedObjects,
    } = body;

    if (!statement || typeof statement !== "string" || !statement.trim()) {
      return NextResponse.json(
        { success: false, error: "Statement is required" },
        { status: 400 }
      );
    }

    const validCategories: MemoryCategory[] = ["decision", "lesson", "preference", "practice", "hypothesis"];
    const chosenCategory: MemoryCategory = validCategories.includes(category) ? category : "lesson";
    const chosenEpistemic: EpistemicKind = epistemicKind === "observation" ? "observation" : "conclusion";

    const entry = createMemory(companyId, {
      statement: statement.trim(),
      summary: (summary || "").trim(),
      category: chosenCategory,
      epistemicKind: chosenEpistemic,
      evidence: Array.isArray(evidence) ? evidence : [],
      context: (context || "Company-wide").trim(),
      contributor: {
        id: "actor:root:admin",
        name: "Instance operator",
        kind: "human",
      },
      reviewStatus: "proposed",
      validity: {
        validFrom: validity?.validFrom || new Date().toISOString(),
        reviewBy: validity?.reviewBy || undefined,
        expiresAt: validity?.expiresAt || undefined,
      },
      relatedObjects: Array.isArray(relatedObjects) ? relatedObjects : [],
    });

    return NextResponse.json({ success: true, memory: entry }, { status: 201 });
  } catch (err: any) {
    return NextResponse.json(
      { success: false, error: err?.message || "Failed to update institutional memory" },
      { status: 400 }
    );
  }
}
