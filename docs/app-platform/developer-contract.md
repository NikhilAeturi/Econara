# Econara app developer contract

The scoped app foundation supports draft 1 and draft 2 manifests with the `files.version.describe` core binding. The wider manifest, publisher portal, hosted execution and MCP sections describe a private pilot design.

## Publish and install a release

An instance operator publishes an immutable manifest for one company, and a human scope manager installs the release in a selected company, workspace, or project. A new workspace or project gets its own installation and grants. An operator can approve a headless manifest directly. To approve a release with a worker interface, configure the publisher's HTTPS origins in `ECONARA_APP_PUBLISHERS`.

```json
{"example.conformance":["https://work.publisher.example"]}
```

Econara excludes its own hostname and accepts only static HTTPS destinations on the operator's approved origins. An embedded `entry` is a relative HTML path served by the publisher. Provide `embeddedOrigin` on publication when the publisher has multiple approved origins. The worker view runs in a sandboxed frame on the publisher's origin. Websites and device setup links open independently. HTTPS device links hand off to an installed app when the device recognizes the association. Launches contain no Econara token, selection, or file data.

Apply `companyId`, `workspaceId`, and `projectId` query parameters for the exact scope at `/api/core/apps`. Browser users invoke through their named session. Agents use their own named bearer keys.

| Command | Request fields and authorization |
| --- | --- |
| `GET` | Discover eligible releases, installed apps, and actions permitted to the caller. |
| `publish` | Instance operator at company scope supplies `manifest` and optional `embeddedOrigin`. |
| `install` | Scope manager supplies `releaseId`, `grantedPermissions`, `allowAgents`, and optional `shareEmbeddedMetadata`. |
| `configure` | Scope manager supplies `installationId`, updated permissions and agent setting, optional embedded metadata setting, and `expectedRevision` for concurrent edits. |
| `suspend`, `resume`, `uninstall` | Scope manager supplies `installationId` and can include `expectedRevision`. |
| `launch` | A person supplies `installationId` and `mode` (`embedded`, `web` or `native:<platform>`). Native launches with an app link also return `fallbackUrl` for setup. |
| `invoke` | Supply `installationId`, `actionId`, `input` with `fileId` and `version`, and an `Idempotency-Key` header. The caller must still be able to read the exact file in the install scope. |

File inspection returns `fileId`, `version`, and the recorded `contentSha256`, with an operation ID and ledger sequence and hash. It reads the requested stored revision. A recorded digest identifies the version. Byte-level integrity checks use the separate file capability. Repeat a request using the same idempotency key and inputs. Suspension, uninstall, grant changes, company offboarding, and changes to approved origins apply on every subsequent invocation, including retries. An embedded view must use the origin-bound worker bridge to receive metadata for a selected version. [Worker bridge](worker-bridge.md)

The platform validates the supported action contract and stores a digest over the manifest and its approved launch targets. The file-version binding covers one typed core read. Publisher services, provider credentials, device account authorization, packaged artifact hosting, and external action execution require additional integration.

## Try the authoring check

Use Python 3.10 or newer in an environment with `jsonschema>=4.18,<5`. Run the following commands from the directory containing this guide.

```sh
python -m pip install "jsonschema>=4.18,<5"
python validate_manifest.py file-version.manifest.json
python -m unittest -v test_manifest
```

The validator prints `Valid draft manifest: example.conformance/file-version@0.1.0`. Open the manifest, change the placement's action to an undeclared name and run the check again. The error names the field to fix and the command exits with a failure status. Restore the action name before continuing. The validator reads local files and works offline once its dependency is installed. The included tests exercise the fixture and failure cases.

The example declares a **read of file-version metadata** from one selected project file and can be published against the scoped gateway. The permission covers the recorded digest and version. The binding applies existing Files authorization, verifies the installation scope, and resolves the explicitly requested revision. [Example manifest](file-version.manifest.json) · [Manifest schema](manifest.schema.json) · [Validator](validate_manifest.py)

## Declare the release

| Manifest field | Meaning |
| --- | --- |
| `publisherId`, `appId`, `version` | Stable publisher namespace and app ID, plus an immutable release number. The registry verifies the publisher, signs or verifies release provenance, computes the canonical manifest/artifact digest and pins it on installation. |
| `targetScopes` | Levels at which the app can be installed. Every installation has an ID and one actual company, workspace, or project. |
| `permissions` and action `uses` | Request capability IDs from a host-owned permission dictionary, with a rationale and required/optional flag. The host resolves each to specific resources, fields, allowed operations and effects. An action becomes unavailable if any permission it uses is declined. |
| `actions` | Local action ID, user-facing title, discovery description, JSON input and output schemas, effect, review floor, declared permissions and binding. Canonical action identity includes publisher, app and action. Invocations and workflow definitions pin the release digest. |
| `binding` | Bind to a reviewed core operation, or to a named operation at a verified HTTPS connection. A core binding must match its registered field projection and permissions. For remote calls `sendFields` lists permitted scalar input fields. The host also supplies protocol identifiers for deduplication and correlation. |
| `connections` | Named destination origin, purpose and external identity mode. Installation identity authenticates the install to its publisher. Linked-user and linked-service modes additionally select a personal or shared provider account. The host stores vault credentials and environment-specific connection IDs separately. |
| `recordTypes` | Optional app-owned types. Declare the source of truth, a read action and its required ID, revision and display-label output fields. An optional search action supplies authorized record references. The host can project the same record into desktop search, a picker and an MCP resource. |
| `triggers` | Optional event-to-action bindings. Map only approved event IDs, subject IDs and revisions into a declared action. The operator activates each trigger separately and assigns its standing service grant and limits. |
| `interfaces` (draft 2) | Optional worker entry points. Declare a packaged embedded view, a standalone web client, native clients by platform, or any combination. Their shared release and install ID bind them to the same actions and grants. |
| `placements` | Optional scoped page, record-menu action, or command. A record menu specifies which object type it accepts and how to bind the selected ID and revision to typed inputs. The shell resolves the actual selection and checks it belongs to this scope. |

Specify what the action really does. `read` observes data, `write` changes state, and `commit` creates a consequential obligation or release. Egress is evaluated independently of effect. Even a read can send data to another company. `review: policy` defers to host policy, `confirm` requires a human confirmation and `independent` requires a distinct authorized reviewer. Host rules and the underlying core operation always set a minimum. A publisher can request stricter review.

The draft uses closed JSON objects and self-contained JSON Schemas. The offline check validates shape, schema syntax, references between actions, permissions, placements and connections, and top-level outbound field declarations. Publisher ownership, registered object types, real adapter coverage, field classifications, safe origins, remote service behavior and policy floors require online conformance and review. For an existing HTTP API, the proposed import tool would turn explicitly selected OpenAPI operations into draft actions for author review. [JSON Schema dialect](https://json-schema.org/draft/2020-12) · [OpenAPI 3.1.1](https://spec.openapis.org/oas/v3.1.1.html)

A record type's full name is `publisherId.appId.localType`. The read action accepts the mapped ID and version and must return the requested revision, or a typed unavailable result. Search is a paginated read with optional query and cursor inputs and an output containing `items` with IDs and revisions, plus a continuation cursor when more matches exist. The host constructs opaque references after checking access. A provider keeps its internal record keys behind those references. Conformance checks the actual search results, field projection and scope. A typed relationship can link to another installed app's record. Resolve it under the receiving caller's authority before using it.

## Declare where a worker can open the app

Use `manifestVersion: "pilot-draft-2"` to add an `interfaces` object. The following is a manifest fragment illustrating three ways to open one installation. The example domains and client IDs are for authoring documentation. The platform team supplies no publisher application.

```json
{
  "interfaces": {
    "embedded": { "entry": "ui/index.html" },
    "web": { "clientId": "publisher-web", "launchUrl": "https://work.publisher.example/open" },
    "native": {
      "windows": {
        "clientId": "publisher-windows",
        "setupUrl": "https://publisher.example/desktop",
        "appLink": "https://launch.publisher.example/open"
      }
    }
  }
}
```

Each interface is independently optional. A native-only publisher can supply its device setup page and register a public native client. A web-only publisher can supply just its web client. `placements` adds host-rendered actions and works in both drafts. The existing file-version example remains a valid draft 1 manifest.

| Entry point | What the publisher supplies | What Econara must verify at release and launch |
| --- | --- | --- |
| Embedded | A packaged HTML entry and its web assets. Any framework that produces a browser bundle can be used. | Resolve the entry inside the signed artifact inventory and verify its digest. Serve it in an isolated, sandboxed origin with a restrictive content policy. Authenticate the bridge and scope each call. Permit external destinations only under declared data policy. |
| Standalone web | A registered web client and a fixed HTTPS launch endpoint. The site can keep its own frontend and backend. | Verify origin ownership, registered client, redirect destinations and the user's provider entitlement. On a new tab, preserve the Econara source page and offer a link back to the authorized record or operation. |
| Native | A public client registration and verified HTTPS setup page for each supported OS. A verified HTTPS app link is optional. | Check the publisher's control of the client and destination and, for app links, the association to that OS app. Offer installation explicitly. When direct launch is unsupported, offer the available alternatives. Authorize via the system browser using OAuth code flow with PKCE. [OAuth for native apps](https://www.rfc-editor.org/rfc/rfc8252.html) |

**Handoff.** Opening an interface and executing a business operation are distinct. Authenticate the worker and authorize the source selection, destination and allowed disclosure before issuing a short-lived, one-use launch reference bound to the client, installation, subject, object revision and return target. The authenticated destination redeems it and rechecks the effective grant and provider account. Keep bearer credentials, raw record contents and trusted approval decisions out of launch URLs. Reopening an old link requires a fresh authorized lookup. Revocation blocks subsequent Econara calls even if the standalone application is still open.

**Working together.** A publisher implements each integrated business operation once as a typed action. The hosted UI may also offer rich editing, shortcuts and local interactions. The agent operates on the action contract and committed record state. In an external client, a person explicitly selects which record to share back to Econara. Revalidate the revision before a write and surface concurrent changes. Sensitive approvals and required human signatures route back to a trusted host surface. If a backend or device is offline, pending external work retains its operation ID and remains pending until verified. A publisher that wants background AI access supplies an available authorized backend or connector for those actions.

The offline validator checks interface declaration and address syntax. Publication must additionally validate artifacts, service and domain ownership, registered client type, app-link associations and integration behavior. A successful offline check establishes manifest compatibility only.

## From a private namespace to release

1. **Register.** A publisher team verifies its namespace, contact and signing identity. The listing records support and privacy links, license or subscription terms, processors, retention/deletion commitments and supported regions.
2. **Develop.** Create a private development company and a project using normal Econara onboarding. Create distinct manager, member and agent identities. For the conformance path, upload an actual file twice and keep both version references. Connect a developer-controlled test service when testing HTTPS delivery. Production credentials and production company data stay in their own environment.
3. **Inspect.** In the proposed action inspector, pick an identity, scope and real selection. See the resolved inputs, permission and egress decision, validation errors, observed state versions and receipt. Test denial with a second project. Proposed TypeScript helpers would cover action declaration, connection verification, record pickers and typed results. HTTP and JSON Schema form the language-neutral contract for other SDKs.
4. **Publish privately.** Upload a signed release to an allowlisted organization. Run conformance against the exact digest. The installer reviews permissions and connections in the same desktop UI used with public releases. Publishing a release never grants tenant access. Privately distributed apps can operate without public marketplace listing.
5. **Upgrade and support.** Release versions and action names used by existing workflows remain addressable. Show the exact permission, egress, processor, schema, pricing and effect changes before rollout. Broader access or changed material terms require sign-off and affected connections may need reauthorization. A rollback can select a compatible approved digest. Keep older runs pinned and display their original contract. A withdrawn or blocked release cannot start new work. [GitHub's installation permission-change precedent](https://docs.github.com/en/apps/using-github-apps/approving-updated-permissions-for-a-github-app)

## Proposed host interface

| Call | Contract |
| --- | --- |
| `POST /v1/scopes/{scopeRef}/installations` | A permitted manager submits release digest, grant choices and connection selections for one scope. Returns an installation ID, activation status and any required next step. An ordinary member can request installation through the host. |
| `GET /v1/scopes/{scopeRef}/actions` | Discover authorized first-party and installed actions. Filter by intent, object type and entry point. Return paginated summaries. Expand an action by reference to get the exact versioned schemas and applicable policy. |
| `GET /v1/objects/{objectRef}` | Resolve an opaque reference with a tenant, owning scope, type, instance and revision behind it. Return authorized fields, provenance, observation time and a host-issued deep link. Missing and inaccessible foreign objects share the same outward result. |
| `POST /v1/installations/{installationId}/previews` | Given action, release and inputs, resolve effects, units, data recipients, estimated limits, revision preconditions and required review. A preview is side-effect free and time-limited. Use the operation call to request a decision or perform work. |
| `POST /v1/installations/{installationId}/operations` | Accept action ID, pinned release, input and, where applicable, intent, expected revision and preview digest. The server derives identity, scope and delegation. Require an idempotency key for mutations and all external dispatches. Return the completed projection or an accepted operation with a status link. |
| `GET /v1/operations/{id}` and `/evidence` | Read current state, next authorized action, decision or provider references, and exportable evidence. Host-rendered approval links open the existing Inbox with this proposal selected. |

Bind a request key to tenant, installation, acting principal and normalized intent. Save its digest, operation ID and result durably. Reusing that key with the same input returns the original operation. Different input under the key returns a conflict. A retry after a version upgrade must still resolve the original ID. Use expected-revision checks and actual kernel read/write footprints for shared state. A caller-provided identity, approval flag, footprint, or tool annotation can never increase authority.

**Operation result.** Every accepted operation carries `operationId`, `traceId`, pinned release, status and links. Successful results include schema-validated `output`, permitted source references and observation timestamps. Pending results carry `nextAction`, such as opening review or polling status. The proposed states are `awaiting_review`, `queued`, `running`, `reconciling`, `succeeded`, `failed`, `denied`, and `cancelled`. A cancellation reports only after the host establishes the effect was prevented, or separately describes any completed effect and compensation. An uncertain remote write remains in reconciliation.

**Errors and recovery.** Use stable machine codes and actionable human text. Examples include `connection_required` with a link for the connection owner, `approval_required` with an existing operation ID, `stale_revision` with an authorized refresh, and `rate_limited` with a retry time. Recovery of an ambiguous outcome uses the existing operation ID. A denied read must not reveal another project's object name or existence. Host diagnostics redact secrets and tenant payloads and permit support correlation by trace ID.

## Identities and data boundaries

| Actor | Authority |
| --- | --- |
| Publisher | Ships signed definitions and listed services. Each tenant issues its own installation authority. |
| Installation | Sets the precise scope, reviewed release, granted operations, data classes, destinations, limits, service bindings and revocation epoch. It is a ceiling on all callers. |
| Person or delegated agent | Acts with a live named principal. A user session delegates the intersection of its rights, the agent's rights, and explicit purpose, amount and expiry. The agent's ID and human principal are both recorded. |
| Background worker | Uses a named installation service principal, explicit trigger and standing grant. Each invocation has an auditable initiating event. A publisher cannot turn an interactive user's token into a scheduled job. |
| Provider or external AI client | Receives credentials restricted to its own audience and purpose, with a short lifetime. The host stores provider refresh tokens and never supplies an operator key or user cookie to an app, iframe or model. |

Use OAuth authorization code with PKCE for external user sign-in, verify the selected provider account and bind the resulting connection to the right tenant and owner. Support revocation, rotation and a reconnect flow that preserves operation IDs. An external MCP client authenticates at Econara's protected resource, negotiates the applicable scope and receives its own audience-bound token. Provider credentials are a separate exchange. [OAuth security best current practice](https://www.rfc-editor.org/rfc/rfc9700.html) · [MCP HTTP authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)

A provider-owned service receives a short-lived signed dispatch identifying the installation, action/release, operation ID, deadline, input digest and authorized field projection. The recipient verifies audience, signature, freshness and idempotency. The gateway validates verified destinations, constrains outbound connections, enforces time/size/request budgets and validates the typed response. Pinning a manifest proves what Econara authorized. A remote service operator can change its implementation. Results from that service carry its identity, service revision when available, and proof level such as provider-attested or independently verified.

**Calling in either direction.** For Econara-to-publisher delivery, the proposed provider contract is `POST /econara/actions/{operation}` to accept a signed dispatch and `GET /econara/operations/{operationId}` to establish its outcome. A synchronous reply can complete a read immediately. An asynchronous reply returns an accepted ID, then an authenticated status or completion callback. Both paths identify the same operation. A callback proves the origin of a report. The host decides which state transition that report permits.

For publisher-to-Econara calls, the proposed SDK exchanges the publisher workload identity and an active installation grant for a short-lived token scoped to the Econara gateway. Interactive calls also need a delegation bound to the named user and action. Background calls need a service grant. The publisher can then resolve authorized records, request a core capability or compose another installed action using the same operation contract. A cross-app call checks the source grant, destination installation, caller, provider account entitlement and transfer policy. The gateway preserves the initiating actor and parent operation throughout. Each hop can only narrow authority. Depth, time, request and resource budgets bound chained calls.

## Events, views and model interoperability

**Long-running work.** Commit intent and a durable dispatch record together under the tenant's active writer. Dispatch outside the transaction. The provider implements an invoke operation and a status lookup by Econara operation ID, with deduplication across retries and restarts. Verify and correlate any completion callback before applying it. A terminal local result and its evidence must survive recovery together. Cancellation, compensation and a confirmed absence of an external effect are separate outcomes. Disable pauses new work. Reconciliation after disable uses existing evidence or an explicitly authorized status-only path. Recovery patterns for durable workflows inform this design. [Fault-tolerant and transactional workflows](https://arxiv.org/abs/2010.06706)

**Subscriptions.** A proposed subscription binds installation, event types, object scope, field projection, grant and destination. Deliver a stable event ID, type, source, timestamp, subject reference, causation/trace ID and schema version. The tenant outbox retains a resumable cursor. Deduplicate deliveries by source and event ID per subscription and derive a stable operation key per installation and trigger revision, retry with backoff, surface exhausted deliveries in diagnostics, and recheck authority before replay. Set self-trigger and chain limits. The existing UI activity stream can refresh a page while durable subscriptions drive integrations. [CloudEvents](https://cloudevents.io/)

**Hosted views.** Start with host-rendered actions and results, the existing desktop sidebar, theme, keyboard search, accessible labels and browser back navigation. Render confirmation and signature dialogs in the host, restore keyboard focus on close, and preserve the operation link on reload. A custom studio or React view in the publisher pilot loads a digest-pinned artifact in an isolated cross-origin frame. A versioned, session-bound bridge supplies theme, locale, permitted selection references and named requests for read, action or navigation. The parent validates the source frame, handshake, message schema and grant for every call. Keep secrets and unscoped runtime objects in the host. Consider the MCP Apps UI extension for compatible assistant clients. [Accessible dialog behavior](https://www.w3.org/WAI/ARIA/apg/patterns/dialog-modal/) · [MCP Apps specification and SDK](https://github.com/modelcontextprotocol/ext-apps)

**Agent interface.** A scoped MCP session maps approved action signatures to stable, collision-checked MCP tool names. `tools/list` and `resources/list` paginate the visible catalog. `tools/call` and `resources/read` recheck the live grant. Changes invalidate discovery caches and can signal a list change. A host may retrieve relevant descriptions first and load detailed schemas on demand. A tool returning `awaiting_review` supplies an operation reference and host link. The assistant can report progress or resume after the decision through the same operation. Signed approvals stay on the trusted surface. Data a provider returns is never a developer instruction. A record reference returned by app A grants app B no right to read it.

## Conformance before a pilot release

| Exercise | Expected evidence |
| --- | --- |
| Perform an entire task in the publisher UI with AI off, then delegate a second change to the selected record | Both use the same versioned actions. The UI shows who made each change and exposes stale-revision handling. |
| Open each advertised interface, including a device without the native client | Selection and account are checked on handoff, the system offers a usable fallback, and opening alone produces zero business writes. |
| Inspect two real file versions from the desktop, SDK and agent | Same selected version, authorized projection, digest, provenance and deep link from all three |
| Switch project, use a stale selection, revoke a grant mid-run, offboard the delegating user | Discovery updates. Reads, dispatches, resumes and cached result retrieval enforce current authority |
| Submit a bounded write twice, approve it in the Inbox, interrupt after remote acceptance | One local operation and one external effect. Status lookup resolves the outcome. The signed proof distinguishes requester, agent, reviewer, publisher and release |
| Decline an optional permission or personal connection | The UI explains which feature is unavailable. Other granted features continue to operate |
| Expand a release's data destinations, pin a compatible release, suspend the publisher | Existing install grants do not expand. New work on suspended releases stops. Historical receipts remain verifiable |
| Lose delivery, replay events, uninstall and restore from backup | Cursor recovery, deduplication, revocations and retention survive restart. Replays respect current permission and destination policy |

For migration, import legacy metadata as an unverified draft and preserve historical installation events. A workspace app ID or project channel may suggest a placement. Activation requires a verified publisher, reviewed release and explicit installation grant. With a blocked or removed release, old links can still show an authorized historical record and the reason execution is unavailable.
