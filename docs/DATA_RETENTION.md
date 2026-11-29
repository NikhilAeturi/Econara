# Private audit notes and recovery

Company administrators can open **Audit ledger → Data retention**, then select the company, a workspace, or a project. Private notes require an expiry of 1–365 days. Each explicit reveal creates an access event. General audit views, exports, and runtime streams omit private details. Erasing a note preserves its ID, classification, scope, dates, category, and original chain link. The signed redaction event records who erased it and when.

Keep identifying text in the private details field. Enter operational records such as resource requests, signed commitments, identity assignments, and workflow history as required for their operational purpose. These records supply the state and evidence used during recovery. Private notes use a separate event schema, so only their details and their private hash nonce are eligible for redaction. The legacy supplier invoice event also supports redaction of specific top-level identifiers through the compliance API.

An active tenant processes expiry when a note comes due, on restore, and on access to the retention page. A tenant loaded on demand after downtime processes expiry before serving its requests. The live writer replaces the ledger file atomically and synchronizes the replacement and its directory before acknowledging erasure. The original payload hash continues to anchor the chain. The company signer authenticates the replacement payload hash. The runtime rejects restored redactions signed with a different key.

## Operational history and personal state

Handoff instructions are operational history. Completing or cancelling a handoff preserves the instructions and both participants’ attribution in the tenant ledger. Current scope access governs who can read the instructions. Signed audit views show handoff attribution. Backups include the full ledger. Use private audit notes for identifying details that require expiry or erasure.

Personal starting and recent places store location IDs in the tenant’s `personal-workplaces.sqlite` file. Unpinning clears the saved starting place in the live database. The recent place reflects the most recent visit. Scope Catch-up stores a per-actor ledger checkpoint with the scope, sequence, and block hash. Its summaries are derived from authorized records when someone opens the view. Restoring an older backup can restore an earlier starting place and show changes reviewed after that backup again. Use named accounts for separate per-person state.

Offboarding revokes actor access and preserves attributed history. Tenant decommissioning is handled through the operator’s storage and backup procedures. Live tenant data, retained backups, and previously downloaded evidence each have their own retention boundary.

## Back up and restore

1. Stop the active writer or take a consistent volume snapshot. Preserve the ledger, files, tenant index, signing keys, and personal work locations database together. Use a separate backup destination with its own access controls and expiration policy.
2. Prefer a backup taken after the latest erasure. Restore it to isolated storage and start a fresh writer with the original signing key. Check **Audit ledger** for valid integrity, then confirm the note is marked erased in **Data retention**.
3. If recovery requires an older backup, restore it in isolation. Expiry processing applies to overdue notes before the tenant opens. Reapply any manual erasures from the newer erasure history before giving users access. The record ID in the restricted note metadata identifies the note to erase. Keep that metadata or a newer sanitized backup separate from the older copy.
4. Expire superseded backups and volume snapshots using the backup system's policy. Copies made before erasure can still contain private details. A filesystem replacement provides logical erasure from the live ledger and backups made afterward. Use the storage system's sanitization procedures when disposing of the physical media. [NIST SP 800-88 Rev. 2](https://csrc.nist.gov/pubs/sp/800/88/r2/final)

Econara uses signed replacement receipts with the existing hash chain. Related research examines how to remove data while preserving independently verifiable history. [Redacting Transactions from Execute-Order-Validate Blockchains](https://arxiv.org/abs/2105.14818)
