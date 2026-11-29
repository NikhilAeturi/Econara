export function keyBindingMessage(companyId: string, actorId: string, publicKey: string) {
  return ["econara:commitment-signing:v1", companyId, actorId, publicKey].join("\n");
}

export function keyReplacementMessage(companyId: string, actorId: string, retiredKeyId: string, publicKey: string) {
  return ["econara:commitment-signing-recovery:v1", companyId, actorId, retiredKeyId, publicKey].join("\n");
}
