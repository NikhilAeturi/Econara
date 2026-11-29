# Files acceptance coverage

The historical suites run against an isolated Econara instance with test hierarchy and actors in temporary storage. The fixture issues credentials through the real access API. It never seeds demo accounts into the running application outside that isolated instance.

| Coverage | Where it runs |
| --- | --- |
| Company, workspace, and project Files, named actor ownership, scope boundaries, uploads, downloads, viewer permissions, and tenant isolation | Production `/api/core/files` with named credentials, including F6, F7-T2-01/05, F8-T1-05, F8-T2-05, F10, F13, and T3-08/10/15 |
| Legacy CAS, Git, source metadata, version diffs, immutable deployment pins, folder/file lifecycle, graph links, and runtime streams | Production compatibility routes with explicit operator credentials, including F1–F6, F8–F12, and the pairwise and enterprise scenarios |
| Signed CapBAC delegation and attenuation, token encodings and rejection, cross-project grants and revocation, generated-file metadata, and concurrent named edits | Real FileService and permission engine in isolated storage, including F7-T1-01–05, F7-T2-02–04, F9-T2-04, T3-03/08–10, and T4-03–05 |
| Protected console routes and selected hierarchy | Authenticated server-rendered route responses and client assets, plus browser journeys under `tests/e2e/console` |

The former seeded actor switcher is covered by authenticated tenant and role selection. Demo BYOC execution is unavailable through the production API without an isolated executor. The graph tests use first-party file capabilities, recorded operations, ontology records, deployment pins, and ledger entries to verify target resolution. The knowledge-node resolver is also exercised directly in `tests/files/m1-storage-git-deployment.test.ts`. External storage providers are tested for safe descriptor validation and fail-closed writes.

Run `npm run build` and then `npm test` to exercise the production compatibility routes and core console. To run the Files suites alone, use `node --import ./tests/helpers/isolate-test-data.mjs --import tsx --test --test-concurrency=2 "tests/e2e/files/*.test.ts"`.
