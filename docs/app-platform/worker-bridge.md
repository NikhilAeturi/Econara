# Worker app views and scoped actions

An instance operator publishes a release from **Applications**. A human scope manager opens **Apps** in the company, workspace, or project, reviews the manifest’s permissions and installs there. Workers with access open the installation in that scope. The URL’s `app` query parameter points to the same installation and is resolved against the caller’s current authority every time.

The live gateway supports one read action, `files.version.describe`. A release can use the host-rendered Files picker without a custom view. The result contains the file ID, version number, and recorded SHA-256. It cannot read file contents. The gateway checks the file, exact scope, installation, action, credential and permission on each call. It writes the operation receipt to the tenant ledger.

To use an app from Files, open **Versions and access**, choose **Open with** on the desired revision and select the app action. This menu shows active installations with a granted `record-menu` placement for `core.file-version`. The destination carries the chosen file, revision and action. The worker can inspect it, share one inspection with the embedded view or prepare the same request for an authorized agent.

Set `ECONARA_APP_PUBLISHERS` to a JSON map of publisher IDs to approved HTTPS origins. Publisher origins must use a distinct hostname from the Econara desktop. An embedded `pilot-draft-2` release declares a relative HTML `interfaces.embedded.entry`. With one approved origin, the entry resolves there automatically. With several, choose the embedded origin when publishing. Website and native app links use approved static HTTPS URLs. Native app links depend on the device’s association and have a setup fallback when both links are declared. [Manifest authoring](developer-contract.md)

## Embedded file metadata

The worker opens the embedded view, chooses a stored file and version in the host, then clicks **Allow one embedded inspection**. This requires the manager to have enabled the separate embedded metadata grant. The host binds one permitted request to the current frame and selection. The publisher cannot select another record by supplying a file ID. Navigating or closing the frame resets the channel.

1. On frame load, Econara sends `{ protocol: "econara.app.v1", type: "connect", challenge }` to the exact approved publisher origin.
2. The publisher checks `event.source === parent` and that `event.origin` is its configured Econara origin. It replies with the same protocol and challenge and `type: "ready"`.
3. Econara verifies the origin, frame and challenge. Its `type: "channel"` response transfers a `MessagePort` to the publisher. Authenticate that response against the same parent, origin and challenge before using `event.ports[0]`.
4. On `type: "selection-ready"` over the port, the worker can use the publisher’s inspect control. That sends `{ protocol: "econara.app.v1", type: "inspect-file-version", requestId }` over the port. Use a unique ID of up to 128 letters, digits, underscores or hyphens.
5. Receive `type: "file-version-result"` and the matching `requestId` with `result: { fileId, version, contentSha256 }`. `type: "action-error"` has code `selection_required` or `action_denied`. Show the status and direct the user to the host to choose a new version when needed.

Econara serves its own pages with a deny-framing policy. The publisher view runs on its separate origin inside a sandbox. The message protocol carries an approved metadata projection. User credentials and cookies stay with their own origins.

## Direct agent calls

An install manager can separately allow agents. From the host file-version action, **Prepare agent request** produces the gateway URL, body, and idempotency key for the current selection. Use the agent’s own issued bearer key for that request. The agent needs its own scoped file-read role. Retry the same command using the same idempotency key.

```sh
curl "$ECONARA_ORIGIN/api/core/apps?companyId=$COMPANY_ID&workspaceId=$WORKSPACE_ID&projectId=$PROJECT_ID" \
  -H "Authorization: Bearer $ECONARA_AGENT_KEY" \
  -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $REQUEST_KEY" \
  --data "$APP_INVOCATION_JSON"
```

The user and agent get the same digest when they inspect the same stored version. Their individual operations have distinct actor attribution. Suspending or uninstalling an app blocks new launches and action requests.
