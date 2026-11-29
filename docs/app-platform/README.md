# Third-party apps in Econara

The scoped app foundation lets an operator publish a release, a manager install it, and a person or enabled agent inspect the same file revision. Publisher HTML can open in an origin-bound worker frame. See the [publish and install guide](developer-contract.md#publish-and-install-a-release) and the [worker bridge contract](worker-bridge.md) for the implemented interfaces.

The broader private pilot design lets a developer publish an action once so a person, a workflow, or an authorized AI can use it in the same project. The publisher supplies domain logic and interfaces. Econara supplies identity, scope, shared records, policy, approvals, recovery, and evidence.

## What a customer experiences

Consider a project lead asking, “Which inspection is due first? Request two bench-hours for it.” This illustrates the intended experience if a publisher supplies inspection records.

1. **Find and install.** The lead searches **Apps** from the project. The listing shows the publisher, what the app can do, supported scopes, external account requirements, cost or subscription terms, and where data goes. **Add to this project** names the actual company, workspace, and project. If the lead lacks install rights, **Request installation** sends a scoped request to the right manager and returns them here after the decision.
2. **Give specific consent.** The install sheet separates reading inspection metadata, sending selected fields to the provider, and requesting capacity. It shows which features need each grant. The manager can enable inspection lookup and leave capacity requests off. Installation, connection to an external account, and permission for an agent to act are three distinct decisions. A shared company connection can spare everyone a second sign-in when the provider and company policy support it.
3. **Do the work in place.** An installed app can add a project channel, a command, or an action on a record. A headless app can contribute just a workflow step. In the inspection view, a row opens the source record and shows its revision or last observation. In the assistant, “this inspection” resolves to that same selection. Users can change or clear the selection, open cited sources, and use a keyboard throughout.
4. **Let the agent carry the task.** The assistant finds the earliest due inspection in the authorized project, cites its source and date, and looks up available bench capacity in Econara. If lookup ordering, units, scope, and grant are sufficient, it submits a request for two hours. If projects or units are ambiguous, it asks one targeted question. If submission is outside its grant, it can show the finding and offer a handoff. The UI distinguishes a submitted request, an approved reservation, and a fulfilled operation.
5. **Resume in any surface.** The independent reviewer sees the inspection, quantity, unit, project, requester, and effect in the existing Inbox. Clicking approval there resumes the original operation. The project channel, assistant, workflow, and audit record link to the same operation. Closing a tab or restarting the service preserves the decision and progress. If the provider goes offline, the user sees what was last verified, when, and who can resolve the remaining step.

### A worker can use the whole app

A publisher can design a complete work surface such as a dispatch board, drawing editor, or inspection checklist. A worker can open it from the project sidebar and finish a task with the mouse and keyboard, with AI turned off. When they choose **Ask AI about this record**, the host resolves the selected record and revision. The assistant can suggest an edit or invoke a named action under its own grant. The worker can inspect the result in the same view and see who changed it. Unsaved edits stay local unless the worker explicitly shares a draft. A change made since the selection prompts a refresh or comparison before a conflicting write.

For example, dragging a job to **Tuesday** on a scheduling board and asking the assistant to “move this job to Tuesday” should invoke the same rescheduling action. Alternate ways of starting a task still check the current schedule revision, the person's or agent's authority and any required review. Both show the recorded outcome. Zooming and sorting are ordinary UI interactions. A signature that requires a human remains a human interaction. An existing website can participate fully for the records and actions its developer exposes through an authorized service interface.

### Which kinds of app can participate?

An Econara installation belongs to one publisher release in one scope. The publisher can offer any combination of these worker experiences in that installation. The customer's desktop website remains the main point of discovery.

| What the publisher has | What the worker opens | How it joins Econara |
| --- | --- | --- |
| A web interface designed for Econara | A full app page inside the company, workspace or project, with familiar navigation around it | The publisher supplies a packaged web view. The host runs it on an isolated origin and provides selected records, theme and approved actions through a narrow bridge. |
| An existing standalone website or web app | **Open website** takes the worker to its own tab and, when supported and authorized, to the same record | A registered web client connects through the API. The publisher may add an embedded view incrementally. An ordinary website link alone enables navigation only. |
| An installed desktop or mobile application | **Open in app** hands the worker to a supported installed client. They can also start inside the native app and connect their Econara account. | The native client uses browser-based authorization and the same scoped API. Where verified app links are supported, the OS can route the user to the client. Otherwise the host offers a declared web view, setup instructions or host-rendered actions. |
| A background service | Its available actions appear in workflows and the assistant. The publisher can also add a host-rendered command or form for workers. | Typed actions and records work independently of a custom UI. |

**Recommended default.** Open the embedded view when available. Label launches to another site or device app explicitly and let the worker choose. An organization installs the integration into a scope once. Installing a native binary on a device and connecting a personal provider account are separate, optional steps appropriate to that publisher. The set of launch options grants no additional data access. Cloud agents can use a provider's authorized online service while a worker's app is closed. A feature implemented only on a disconnected device is unavailable to a cloud agent until the publisher supplies an authorized online path.

### Desktop surfaces and ownership

| Surface | What the user can do | Who owns the behavior |
| --- | --- | --- |
| Company → Apps | Set allowed publishers, review private listings and requests, inspect connections, disable an app across the company | Econara owns governance and exposes entitled scopes only |
| Workspace → Apps | See available approvals, install here, manage allowed projects and rollout | A workspace manager acts within company policy |
| Project sidebar and record menus | Open a pinned app view, act on the selected file or domain record, share a deep link | Publisher defines the action and view. Econara resolves the selection, permission, and browser history |
| Command palette, assistant, Workflow editor | Find actions by intent, inspect inputs and effects, compose steps, reopen a run | All use the same filtered catalog and action versions |
| Inbox, Operations, Audit ledger | Approve, track, recover, and verify work from any installed app | Econara owns the trusted review UI, operation status, and evidence |

Company approval makes an app *available*. An installation selects where a release is active. A channel pin changes navigation only. A workspace can offer the same release to several projects, with a distinct activation, grant, and connection policy for each. A company-level app has access to company-level records according to its grant. Listing descendant records requires both explicit coverage and the caller's permissions for each descendant. Opening a deep link resolves the current identity and scope again.

The proposed agent settings let a user choose **Read only**, **Prepare for review**, or **Act within limits** for each installation. The last choice names the permitted actions, records, budget and expiry. A manager sees the same choices and can set stricter company ceilings. The assistant shows which mode it is operating under and links to its activity. Changing the mode preserves any independent approval or signing requirement of the underlying operation.

A desktop app should feel familiar on its first open. The host supplies record pickers, breadcrumbs, theme and locale, loading and empty states, decision previews and error recovery. A person can see why an available feature needs a connection and return to the same record after connecting. Private capabilities and foreign object names stay out of search results. **Open in provider** is an optional deep link for users who already have access there.

## What a developer gets

- **A portable release format.** A versioned manifest declares typed actions, requested permissions, data destinations and optional UI placements. A developer can start with one action and zero views. A reviewed release pins its manifest and assets by digest. The offline authoring kit includes a schema, a complete metadata-only example and a working validator. [Developer contract](developer-contract.md)
- **A short path from code to first use.** The proposed developer console gives a team a private publisher namespace, a blank development company, separate manager and agent identities, an install preview, and an action inspector. The developer uploads a real file, exercises the action with each identity, and opens the resulting trace. Local validation can run in CI. Proposed SDKs generate types and clients from the wire contract. An HTTPS handler can be written in any language.
- **Two ways to supply logic in the pilot.** A release may bind to an approved core operation or call a verified publisher-hosted HTTPS service through Econara. Host-rendered forms, record actions and result cards make either usable from day one of the pilot. The private publisher pilot includes a full-page worker UI and separately registered standalone clients. Hosting publisher compute inside an Econara-managed executor is a later delivery. All use the same installation grants and actions.
- **Feedback useful to a maintainer.** An inspector shows the effective scope, input validation path, policy decision, version, permitted output and correlation ID. The publisher sees diagnostics for its own service. The customer controls access to payloads. Version checks, permission diffs, test installs, release promotion, rollback, support contact, and deprecation notices belong in the same developer console.

## How AI and apps share context

An agent needs four operations. It must be able to **find** a relevant action, **read** the specific records it needs, **act** within its grant, and **follow** the outcome after a human or external service takes over. Each actionable control in a publisher view should have a typed equivalent in the catalog. Presentation-only controls such as sorting a table can stay local.

| Step | Behavior |
| --- | --- |
| Resolve context | The host supplies the active company, workspace, project, installation, selection and revision. Record references identify a type and owner. The UI shows scope and selected records beside the request. Switching projects starts a new context and clears old selections and discovery caches. |
| Discover | Search the authorized catalog by intent and object type. Return brief titles, effects and permission requirements for a small relevant set. Fetch full input/output schemas only for the chosen actions. Keep the index and result caches permission-aware. A discovery result never confers authority to invoke. |
| Decide and act | The gateway validates the caller, delegation, installation, release, object access, destination, budget and policy at execution. A model can request a permitted write, get an independent review, or hand a blocked action to its user. An agent cannot serve as its own independent reviewer. |
| Show evidence | Return structured data, source references, freshness, and an operation link. Selected records and results are data even when they contain instructions. A model uses the tool result's status to report success, request review, or surface an unknown outcome. |

A project agent acting for a person gets the intersection of that person's current rights, the agent's delegated rights, the installation grants, and the selected objects' policies. A scheduled workflow uses its own named service identity and an explicit standing grant with limits and expiry. Offboarding a person invalidates grants and personal connections that depend on them. Policy also controls which external model, if any, may receive each data class. Sending file contents to a model or publisher requires a separate disclosure grant.

Internal agents call the gateway directly. External assistants can use an authenticated Model Context Protocol (MCP) adapter. It exposes allowed actions as tools, shareable records as resources, and results as structured data with links. A publisher describes a capability once. Desktop UI and workflow access continue to work with any model provider. Retrieving a few relevant descriptions is a practical way to keep large catalogs usable with limited context. [MCP tools](https://modelcontextprotocol.io/specification/2025-11-25/server/tools) · [MCP resources](https://modelcontextprotocol.io/specification/2025-11-25/server/resources) · [Gorilla research on API retrieval](https://arxiv.org/abs/2305.15334)

## What the platform must own

```mermaid
flowchart LR
  UI[Desktop app view] --> G[Scoped action gateway]
  W[Workflow or internal agent] --> G
  AI[External assistant] --> M[MCP adapter] --> G
  G --> P[Scope, grants and policy]
  P --> K[Core operation]
  P --> I[Independent review in Inbox]
  I --> G
  P --> D[Durable dispatch to publisher]
  K --> R[Operation and evidence]
  D --> R
```

**Shared records.** The world model owns Econara resource quantities, commitments, scoped files and operational state. Publishers can define namespaced record types, units and relationships as the object registry grows. A native app can make Econara the authoritative store for its records. An existing SaaS can remain authoritative for its own records. Its adapter exposes a scoped reference, observed revision, selected fields and observation time. Links between records can cross apps. Each read and each destination receives its own authorization check. A provider observation and a core reservation have different sources of truth and should be labeled accordingly.

**Composition.** A developer declares readable record types with stable IDs and revisions, actions with typed inputs and outputs, and optional event triggers. An app can hand a reference to another installed app or a built-in workflow. The host checks the source projection, destination permissions and any external disclosure before passing it on. For one tenant's local records, the gateway should validate the combined state footprint and commit related kernel changes and their evidence together. When a provider owns part of the change, record the local intent, verify the provider outcome and reconcile or compensate before reporting completion.

**Human control.** The host renders consent, credentials, approvals and signatures on trusted Econara surfaces. Policy can authorize routine work in advance within an amount, resource, frequency and time window. An operation requiring an independent approver shows the exact parameters, recipients and proposed effect. Approval binds the digest of that proposal and the pinned release. Changed material inputs require a new decision. Scope and revocation are rechecked before dispatch. Existing signed commitments retain their signing requirements.

**Failures people can understand.** Distinguish missing access, disconnected provider, stale revision, budget exhaustion, waiting for review and uncertainty about an external write. Each state offers an authorized next action such as reconnect, refresh, request review, or check provider status. Record an idempotency key and intent before dispatch. A timeout after a provider accepted work enters reconciliation. Retrying a button, model call, or approved workflow must never silently issue a second business request.

**Operation and exit.** Managers can see active grants, authorized destinations, recent runs and affected projects. Disabling an installation immediately blocks new calls, event deliveries and discovery for that scope. Show in-flight work, unresolved external effects and dependent workflows. On uninstall, revoke connections unique to the installation, release its reference to shared connections, and offer export/deletion according to the retention policy. Keep required evidence and a readable historical record link. External deletion has a separate provider acknowledgment. Backups must replay revocations and erasures before serving data.

## Fit with the repository today

| Shipped foundation | Gap this proposal addresses |
| --- | --- |
| The scoped gateway publishes immutable releases in one company and stores installations and grants at exact scopes. It rechecks suspension, actor access and publisher origins at use. [Gateway](../../src/app/api/core/apps/route.ts) · [Developer guide](developer-contract.md) | Publisher enrollment, artifact and release signing, and public distribution |
| Scoped app workbenches support a host-rendered file version action and optional publisher web, embedded and device launch links. [Worker bridge](worker-bridge.md) | Packaged artifact hosting, native client authorization and provider connections |
| Named people and explicitly enabled agents can invoke the same file-version binding and correlate the result to the scoped ledger. [Action platform](../../src/lib/apps/platform.ts) | A broader action catalog, app-backed workflow steps and MCP |
| Integrations lists configured inbound telemetry connectors. Hosted partner code still requires an isolated executor. [Integrations](../../src/app/integrations/page.tsx) · [Middleware](../../src/middleware.ts) | Outbound delivery, provider reconciliation, connections and hosted compute |

## Delivery order and proof

1. **Prove the private installation.** Build release identity, a scoped install/grant store, object resolver, action gateway, and one host-rendered record action. Use the existing Files service as the platform-owned conformance target. An author, a project manager, and an ordinary member should each complete their part from a fresh company. A named test agent must be able to invoke the same gateway under its explicit grant. The installation and its data must be invisible to a sibling project and a second tenant.
2. **Prove the experience across surfaces.** Add filtered action discovery, a workflow step and MCP tools/resources. A member and a delegated agent inspect the same uploaded revision and get the same digest. A bounded capacity request goes to a separate human's Inbox. Interrupt and resume it, verify a single effect and export its evidence. A role change between discovery and execution takes effect immediately.
3. **Onboard a publisher with its own service.** Add verified origins, scoped connections, field-level egress, durable dispatch and reconciliation, diagnostics, upgrades and uninstall. A participating external developer connects a service they control. Exercise duplicate deliveries, an unknown outcome, loss of provider access, an upgrade requesting new access, and uninstall during a run. Verify which data actually left Econara. Before opening the private publisher pilot, demonstrate a full worker UI with AI off and a handoff to the same record in the assistant. Exercise each advertised web or native launch and its fallback. These checks establish which launch modes a release can advertise.
4. **Expand distribution and UI.** Add reviewed public listings, additional embed placements and optional isolated hosted compute after the pilot establishes demand. Include accessibility, publisher verification, incident suspension and compatibility checks before exposing each mode. Listings disclose existing provider subscriptions and seat requirements. If an entitlement lapses, mark the affected action unavailable and preserve authorized export and receipt access. Native marketplace billing is a separate product decision.

Observe four tasks with first-time users and developers. Measure time from the authoring guide to a successful private call, time from install to the customer's first useful result, whether a reviewer can explain the effect and data destination before approving, and whether an agent finishes a cross-app task with the correct citations and policy outcome. Track failed installs and recovery by cause. Set rollout targets from observed pilot results.

The first implementation milestone is complete when a real file version can be inspected from a project record menu and by a named agent using the same installation, and suspending that installation closes both paths. The acceptance target exercises Econara's own platform without building a third-party business application.
