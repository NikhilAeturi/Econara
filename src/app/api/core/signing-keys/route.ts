import { NextResponse } from "next/server";
import { z } from "zod";
import { authenticateRequest, coreFailure, requestScope } from "@/lib/api/principal";
import { bearerCredential } from "@/lib/api/actor-session";
import { CoreError } from "@/lib/core/authority";
import { verifySignature } from "@/lib/crypto/keys";
import { keyBindingMessage } from "@/lib/core/signing-message";

const binding = z.object({
  action: z.enum(["bind", "replace"]).default("bind"),
  publicKey: z.string().regex(/^[a-f0-9]{64}$/),
  signature: z.string().regex(/^[a-f0-9]{128}$/),
  retiredKeyId: z.string().regex(/^commitment-[a-f0-9]{64}$/).optional(),
});

export async function POST(request: Request) {
  try {
    const { companyId } = requestScope(request);
    const { runtime, principal } = await authenticateRequest(request, companyId);
    const { action, publicKey, signature, retiredKeyId } = binding.parse(await request.json());
    if (action === "replace" && (!retiredKeyId || !bearerCredential(request))) {
      throw new CoreError("Select the lost signing key and confirm your current access key.", 403);
    }
    const keyId = `commitment-${publicKey}`;
    if (action === "bind" && !verifySignature(keyBindingMessage(runtime.companyId, principal.actorId, publicKey), signature, publicKey)) {
      throw new CoreError("The signature does not demonstrate control of this key.", 400);
    }
    const key = await runtime.resourceOperations.transact(async () => {
      await authenticateRequest(request, runtime.companyId);
      if (action === "replace" && retiredKeyId) {
        return runtime.identity.replaceCommitmentKey(principal.actorId, retiredKeyId, publicKey, signature);
      }
      const actor = runtime.identity.getActor(principal.actorId);
      const existing = actor?.keys.find((item) => item.keyId === keyId);
      if (existing?.state === "active") return existing;
      if (existing) throw new CoreError("This signing key was retired.", 409);
      if ((actor?.keys.filter((item) => item.state === "active" && item.keyId.startsWith("commitment-")).length ?? 0) >= 20) {
        throw new CoreError("This identity has reached its signing key limit.", 409);
      }
      const bound = runtime.identity.bindKey(principal.actorId, {
        keyId, publicKeyHex: publicKey, purpose: "signing", validFrom: new Date().toISOString(),
      });
      await runtime.ledger.whenDurable();
      return bound;
    });
    return NextResponse.json({ key }, { status: action === "replace" ? 200 : 201, headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return coreFailure(error);
  }
}
