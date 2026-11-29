# Production release and recovery

Build each release in its own directory with Node.js 22.13 or later and the committed lockfile. Keep the last approved build and its dependencies available for rollback.

```sh
npm ci
npm run build
npm test
```

Configure the service's environment through its supervisor or a secret store. Set `ECONARA_OPERATOR_KEY`, `ECONARA_SESSION_SECRET`, and the exact HTTPS `ECONARA_PUBLIC_ORIGIN` before starting the service. Use independent random values for the two secrets. Point `ECONARA_RUNTIME_STORAGE_DIR` and `ECONARA_FILES_DATA_DIR` to subdirectories of the same persistent local or block volume. Set `ECONARA_COMPANY_ID` before the first boot and keep it stable during upgrades. Keep the application release directories separate from tenant data.

Run the application with a dedicated unprivileged account and a service supervisor. Bind the app to loopback and expose the public hostname through the proxy.

```sh
npm start -- --hostname 127.0.0.1
```

For a public hostname with DNS directed to the server, this Caddyfile obtains and renews the HTTPS certificate and checks backend readiness. Keep Caddy's admin listener private. [Caddy HTTPS setup](https://caddyserver.com/docs/quick-starts/https) · [Reverse proxy health checks](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy#active-health-checks)

```caddyfile
{
  metrics
}

console.example.com {
  reverse_proxy 127.0.0.1:3000 {
    health_uri /api/health
    health_interval 10s
    health_timeout 5s
  }
}
```

Monitor `GET /api/health` through the public TLS endpoint. A successful check returns HTTP 200 with `{"ready":true}` after state recovery and writer acquisition. Alert on repeated probe failures, proxy 5xx responses, persistent disk growth, and stale backups. Scrape Caddy's upstream-health gauge from its private admin listener. In the app, use operational reports and Inbox alerts to track approval age, workflow failures, and missed commitments. [Caddy metrics](https://caddyserver.com/docs/metrics)

## Back up and restore

1. Record the deployed build ID, data roots, and retained signing-key configuration. Stop the active writer for a quiescent copy or take a consistent snapshot of the data volume.
2. Back up the runtime state and file data together. The runtime state includes the tenant index, ledgers, tenant keys, and each tenant’s `personal-workplaces.sqlite` database. Preserve any configured ledger signing seed and the session secret through the secret store. Store an encrypted copy and checksum separately from the live volume.
3. Restore into empty storage in an isolated environment. Check the archive checksum, readiness through HTTPS, tenant and scope discovery, a protected file download, and signed audit verification against the trusted pre-backup public key. Confirm user access, handoff history, saved starting places, and Catch-up checkpoints before reopening traffic. Follow the erasure recovery sequence for older backups. [Data retention and recovery](DATA_RETENTION.md)

## Upgrade and roll back

1. Record the baseline release and make a pre-upgrade backup. Test the candidate against a restored copy, then stop the existing writer and start the candidate with the production data roots. Gate traffic on the HTTPS readiness probe and confirm the first scoped write and signed evidence.
2. To revert a compatible release, stop the candidate and run the previous build on the same volume. Recheck readiness, audit integrity, and writes accepted by the candidate. Establish compatibility for the data and events accepted by both versions before doing this on a live volume.
3. For incompatible changes, retain the candidate volume for reconciliation and restore the pre-upgrade backup into separate storage for the previous build. Changes accepted after the backup need reconciliation before operations resume.

Older binaries cannot enforce scoped collateral, delegations, versioned workflows or Inbox policies introduced by this release. After the first such write, use the incompatible-change recovery procedure when reverting to a binary that predates those features. Retain the company public keys used to verify historical evidence. The current scoped verifier accepts both version-one signed pages and version-two pages with Merkle proofs. Legacy operator compliance reports produced before the generator signed author and policy summaries require regeneration for full metadata verification.

## Rehearse with two builds

Install Caddy 2.11 or later, OpenSSL, and tar on the rehearsal host. Pass two clean directories containing completed production builds. These directories should contain release code and dependencies. The rehearsal generates its own secrets and certificates and binds only to loopback.

```sh
node --import tsx scripts/rehearse-release.ts /path/to/previous-release /path/to/candidate-release
```

Set `ECONARA_CADDY` if the executable is outside `PATH`. The rehearsal checks TLS, secure cookies, readiness, writer exclusion, Caddy outage metrics, state restoration from an archive, and byte-for-byte file recovery. It verifies scoped audit evidence with the original public key, upgrades on the live rehearsal data, writes a compatible operation, then rolls back and reads that operation through the previous build. Run a separate rehearsal for migrations or policies whose new events an older build cannot interpret. Repeat staging checks with your actual proxy, storage, secrets provider, and monitoring before production cutover.
