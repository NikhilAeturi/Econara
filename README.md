# Econara

Econara Part A is a domain-agnostic operations kernel and console. Companies define units and resource pools. Workspaces and projects receive scoped capacity and roles. People and agents submit requests, independent human reviewers approve reservations, and the ledger records signed evidence of decisions and capacity changes.

The console includes scoped files, live presence, access management, and bilateral commitments. Accounting, FX, and industry-specific workflows can live in separate capability packs.

## A workday in Econara

**Overview** opens your last workspace or project view through **Continue working**. Use **Set starting view** inside a workspace or project to go straight there at your next sign-in. The choice can be a particular folder, file or installed app. Opening a shared record link takes you to that record after sign-in. Econara checks current permissions before restoring a view.

**My work** gathers decisions you can make, workflows you can recover, handoffs assigned to you, outstanding commitment actions and your approved manual reservations. Open an item to work on the original record. The decision brief shows the impact of a resource decision using current capacity and links to its evidence. Company reporting is available from the disclosure on Overview.

Use **Team handoffs** in the project or workspace to give a named colleague one concrete next step. The recipient can complete it from My work. The sender can cancel it. Both can reopen its history. **Since your last visit** records a personal starting point on the first visit and shows subsequent outcomes in that scope. Open the source before marking a batch reviewed.

Personal starting views and recent locations are stored in the tenant runtime directory in `personal-workplaces.sqlite`. Include that directory in instance backups alongside file storage and the ledger. The server stores one recent location and one optional starting location per actor.

## Start an instance

Use Node.js 22.13 or later. A new instance starts without example resources, workspaces, projects, or actors.

1. Run `npm ci`.
2. Set `ECONARA_OPERATOR_KEY` in `.env.local` or in the process environment.
3. Run `npm run dev` and open `http://localhost:3000`.
4. Sign in with the operator key. Register a resource under **Resources**, then create a workspace and a project and allocate capacity from their parents.
5. In **People & access**, create separate requester and approver identities. Assign each the appropriate roles in the workspace and project. Copy an invitation link for a human, or issue an individual access key for an agent.
6. Use the requester’s key to submit a request. Use the human approver’s key to open **Inbox** and approve it. Download the signed evidence from the operation.

Use **Workflows** at company or workspace level, or **Agent Operations** inside a project, to start a resource fulfillment workflow. It requests capacity, waits for independent human approval in **Inbox**, and records consumption after approval. Reviewers can mark a request as read while leaving it pending. The workflow and Inbox resume from durable records across restarts.

Invitation links are single-use. Share them directly with the intended recipient. A signed-in person can rotate their access key in **Settings** by confirming the current key. Company administrators manage invitations, recovery, credential rotation, and offboarding in **People & access**. Offboarding revokes the actor’s credentials, sessions, and scope authority while retaining historical attribution.

To sign a commitment, each party enables signing on their browser. The browser stores the non-extractable private key in IndexedDB. Drafts pin both parties’ public keys. If you lose a device, sign in on the replacement device and use **Replace lost signing key** in Commitments. Confirm with your current personal access key. An administrator can issue a recovery invitation to your existing identity if you also lost that access key. Reissue a pending draft after replacing its key so both parties can sign it with active keys. The original draft and signatures remain available as evidence. [Web Cryptography Level 2](https://www.w3.org/TR/webcrypto-2/) · [NIST authenticator lifecycle guidance](https://pages.nist.gov/800-63-4/sp800-63b/events/)

In **Commitments**, a proposer can withdraw an unsigned offer and a counterparty can decline a signed offer before countersigning. Once both have signed, either party can draft a change or propose mutual termination. Each party signs the proposal before it takes effect. An amendment preserves the prior terms and signatures in the version history. Missed deadlines expire commitments awaiting activation and flag unfulfilled active commitments as breached.

**Inbox → Alerts** shows workflow failures and recoveries, commitment reminders, and missed deadlines in authorized scopes. Reminders appear within 24 hours of a deadline. A missed deadline escalates to scope managers after 24 hours if it remains unresolved. The writer records transitions durably and catches up after downtime. [Temporal durable timers](https://docs.temporal.io/workflows) · [Fault-tolerant and Transactional Stateful Serverless Workflows](https://arxiv.org/abs/2010.06706)

| Variable | Purpose |
| --- | --- |
| `ECONARA_OPERATOR_KEY` | Required bootstrap operator credential. Generate with `node -p "require('node:crypto').randomBytes(32).toString('base64url')"`. Use a named account for day-to-day access. |
| `ECONARA_SESSION_SECRET` | Separate HMAC secret for named browser sessions. Use another random key generated the same way. The operator key is the fallback if unset. |
| `ECONARA_PUBLIC_ORIGIN` | Exact HTTPS origin when running behind a reverse proxy. Enter the origin without a trailing slash. |
| `ECONARA_COMPANY_ID` | Primary company ID. Defaults to `company-local`. Set it before populating the instance. |
| `ECONARA_COMPANY_NAME` | Name used to initialize the primary company. |
| `ECONARA_DATA_DIR` | Persistent directory for tenant state and files. Defaults to `.econara-data`. |
| `ECONARA_RUNTIME_STORAGE_DIR` | Optional persistent location for the runtime ledger, tenant index, and signing keys. |
| `ECONARA_LEDGER_PRIVATE_KEY` | Optional 32-byte Ed25519 seed in hex for the primary company. Otherwise the runtime creates a tenant signing key in its persistent directory. Preserve the signing key together with the ledger. |
| `ECONARA_MARITIME_WEBHOOK_SECRET`, `ECONARA_FREIGHT_WEBHOOK_SECRET`, `ECONARA_TREASURY_WEBHOOK_SECRET`, `ECONARA_GPU_WEBHOOK_PUBLIC_KEY` | Optional credentials for the corresponding connector adapters. The core flows use the instance’s own credentials. |

## Connect an agent or app

An agent sends its issued access key as `Authorization: Bearer <access-key>` over HTTPS. Individual keys expire after 90 days. Agents can rotate their current key with `POST /api/session` and `{"action":"rotate"}`. Save the newly issued key before continuing. Rotation revokes the previous key and its sessions.

| Endpoint | Use |
| --- | --- |
| `GET /api/core/hierarchy` | Discover the company, workspaces, projects, and allowed actions. |
| `GET /api/core/operations` | Read capacity and operations. Set `rollup=true` to see authorized descendants. |
| `POST /api/core/operations` | Submit `request`, `approve`, `reject`, `withdraw`, `release`, or `fulfill`. Supply an `Idempotency-Key` header and reuse it when retrying the same command. |
| `GET /api/core/operations?receipt=<operation-id>` | Download the operation’s signed evidence. |
| `GET /api/core/files` | List files and folders in the selected scope. |
| `GET /api/core/commitments` | View the scope’s commitments, signatures, and available fulfillment evidence. |
| `POST /api/core/commitments` | Use `cancel` for unsigned offers. Use `draft_amendment` or `draft_termination` with `expectedVersion`, then obtain each party’s `sign_proposal` signature. |
| `GET /api/core/workflows` | Discover built-in workflows, available resources, and scoped runs. Use `rollup=true` to include authorized descendants. |
| `POST /api/core/workflows` | Start `resource-fulfillment` version `1` with `action`, `workflowName`, `version`, and an `input` object containing `resourceId`, `amount`, and `reason`. Supply an `Idempotency-Key`. Authorized actors can resume a paused run using `{"action":"resume","workflowId":"wf-…"}`. |
| `GET /api/core/inbox?rollup=true` | Read pending reviews and updates in authorized scopes. Use `filter=review` for the approval queue. |
| `POST /api/core/inbox?rollup=true` | Mark a visible notification as read with `{"action":"acknowledge","id":"…"}`. Approval and rejection go through `/api/core/operations`. |
| `GET /api/core/inbox?filter=alerts` | Read workflow and commitment alerts. Acknowledge through POST with the same scope and filter. |
| `GET /api/audit?workflowId=…` | As a human company admin, download the signed workflow checkpoints and resource receipts. |
| `GET /api/audit?format=evidence` | Export a signed page of audit records. Filter by scope, time range, category, actor or trace ID. Company admins and human scope managers can export records within their authorized views. |
| `GET /api/core/metrics?days=30` | Read approval age, workflow outcomes, and capacity activity. Use `days=7`, `30`, or `90` and `rollup=true` for authorized descendants. |

Include `companyId`, `workspaceId`, and `projectId` in the query as appropriate. Project permissions are bounded by workspace permissions. A transfer requires visibility at both ends and an independent reviewer authorized at both ends.

Verify signed exports using a trusted copy of the company’s public signing key.

```sh
node --import tsx scripts/verify-resource-evidence.ts ./operation.json "$ECONARA_TRUSTED_SIGNER"
node --import tsx scripts/verify-workflow-evidence.ts ./workflow.json "$ECONARA_TRUSTED_SIGNER"
node --import tsx scripts/verify-audit-evidence.ts ./audit.json "$ECONARA_TRUSTED_SIGNER"
```

## Verification and deployment

Compile the app and run the core and production console tests.

```sh
npm run build
npm run test:core
npm run test:console
```

Console browser acceptance covers onboarding, workflow approvals, commitments, and signing-key recovery in desktop Chromium at 1440×900. Set `ECONARA_PLAYWRIGHT_MODULE` to an installed `playwright-core` module and run `npm run test:console` after a production build. Set `ECONARA_CHROMIUM_PATH` to use an existing Chromium installation. Set `ECONARA_TEST_VIEWPORT=laptop` for 1280×800. For a responsive phone check use `ECONARA_TEST_VIEWPORT=phone`. Set `ECONARA_TEST_BROWSER=webkit` to exercise either layout in WebKit. [Playwright browser setup](https://playwright.dev/docs/browsers)

Run a single active writer on a persistent local or block volume. The runtime acquires a SQLite-backed writer lock before loading the ledger. A standby can take ownership after the active process exits. Monitor `GET /api/health`. It returns 200 after recovery and 503 while the writer is unavailable. Preserve the lock files alongside the ledger during normal operation. [SQLite transaction locking](https://www.sqlite.org/lang_transaction.html)

Serve HTTPS through a reverse proxy. Back up the ledger, files, tenant index, and signing keys together and verify restore with a copy of the volume. The file limit is 25 MiB per upload.

See the [release and recovery runbook](docs/RELEASE.md) for deployment, monitoring, and a two-build rollback rehearsal.

See the [data retention and restore guide](docs/DATA_RETENTION.md) for private note expiry, signed erasure, and restoring from older backups.

See the [release runbook](docs/RELEASE.md) for the TLS, monitoring, backup restore, and rollback rehearsal.

On restart, interrupted workflows pause at their persisted checkpoints. Trusted task handlers can use `context.idempotencyKey` with their provider and supply `reconcile` or `reconcileCompensation` to establish the result. A verified capability result also allows recovery. Unresolved outcomes stay paused. [Fault-tolerant and Transactional Stateful Serverless Workflows](https://arxiv.org/abs/2010.06706) · [Temporal activity idempotency](https://docs.temporal.io/activity-definition)

Hosted third-party execution requires an isolated executor. The full `npm test` command includes the Files suites with isolated tenant fixtures and production authorization. [Files test coverage](tests/e2e/files/README.md)

The architecture is described in [Part A](docs/BUILD_PLAN_PART_A.md) and [Hierarchy and App Ecosystem](docs/HIERARCHY_AND_APP_ECOSYSTEM_PLAN.md). The workflow scheduler uses declared state footprints and checkpoints to coordinate tasks. See [Tracking State Footprints](https://arxiv.org/abs/2610.03140) and [Agentic Transaction](https://arxiv.org/abs/2608.13900).

The Apps surface supports scoped installs, publisher-hosted interfaces and a file-version metadata action available to authorized people and agents. The developer proposal also describes future integrations. [App platform guide and proposal](docs/app-platform/README.md)

See the [Part A completeness audit](docs/PART_A_AUDIT.md) for the shipped first-party product paths, acceptance coverage and deployment checks.
