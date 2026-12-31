# Vercel temporary workspace research

Research date: 2026-12-31. Sources below are official Vercel documentation; plan quotas and prices are time-sensitive and must be checked before deployment.

## Vercel Blob (Hobby)

Vercel Blob is available on all plans. Hobby includes 1 GB-month storage, the first 10,000 simple operations, first 2,000 advanced operations, and first 10 GB transfer. The included Hobby usage is shared across Vercel services in the project. Hobby usage beyond limits can pause Blob access until 30 days later; it does not charge overages. Deleting blobs is free, but counts toward operation rate limits. Private stores require authenticated reads and writes. Vercel's Python SDK supports private uploads, reads, lists, deletes and OIDC in a Vercel deployment. Its docs explicitly require the app to authorize each user's ownership before read/delete; a private URL by itself is not authorization. Large client uploads can bypass the Vercel Function request body limit, but the server must authorize/tokenize the upload first.

Sources: [Blob usage and pricing](https://vercel.com/docs/vercel-blob/usage-and-pricing), [Private Blob storage](https://vercel.com/docs/vercel-blob/private-storage), [Python SDK](https://vercel.com/docs/vercel-blob/python-sdk-reference), [Blob security](https://vercel.com/docs/vercel-blob/security), [client uploads](https://vercel.com/docs/vercel-blob/client-upload).

## Vercel Sandbox

Sandbox is a Linux Firecracker microVM for executing code/builds, not object storage. Hobby includes 5 active CPU-hours/month, 420 GB-hours provisioned memory, 5,000 creations/month, 20 GB transfer, 15 GB lifetime drive storage, 10 concurrent sandboxes, and a 45-minute max session. Exceeding Hobby quotas pauses creation until the 30-day wait. Each sandbox consumes compute/memory while running; stopping persistent sandboxes snapshots the filesystem and snapshot storage has separate limits/pricing. Non-persistent sandboxes discard state at stop. The security guide describes kernel/filesystem/network namespace isolation, with outbound internet enabled by default. This is unnecessary and too quota-fragile for one microVM per ordinary file-chat visitor.

Sources: [Sandbox overview](https://vercel.com/docs/sandbox), [Sandbox pricing/quotas](https://vercel.com/docs/sandbox/pricing), [Sandbox security](https://vercel.com/docs/sandbox/concepts/security), [persistence](https://vercel.com/docs/sandbox/concepts/persistent-sandboxes).

## Architecture conclusion

Use a logical temporary workspace per browser chat session, with private Blob objects scoped under an unpredictable workspace identifier when a Blob store is connected; do not provision Linux microVMs for plain file uploads. Keep local FileStore for single-process self-hosting/test. A pagehide beacon can request cleanup on refresh/close but is best-effort only: browsers may terminate without delivering it. Enforce 30-minute idle expiration on every server operation and run periodic cleanup (or rely on Blob lifecycle/periodic deletion as available) because client close signals and Vercel in-memory timers are not durable. Vercel Functions are stateless/ephemeral, so a process-local store cannot support upload then later read; deployment must connect a private Blob store. A per-browser secret must gate each request, and every file ID must be checked against the active workspace, never against another session's identifiers.

## Schedules and lifecycle cleanup

Vercel's current Schedules docs allow Hobby cron schedules no more frequently than every 15 minutes and require/allow the plan's 15-minute jitter window. A static `schedules` entry can target a path with a request method. This makes periodic cleanup available, but it does not guarantee deletion exactly at 30 minutes: a 15-minute schedule plus jitter may leave an idle object for roughly 30–45 minutes (or longer if the invocation fails). A scheduled endpoint must authenticate the Vercel `CRON_SECRET` bearer header and fail closed when the secret is absent. Do not confuse the current Schedules limits with legacy Cron documentation that has different plan constraints.

Sources: [Schedules limits](https://vercel.com/docs/schedules/limits), [static schedule configuration](https://vercel.com/docs/schedules/configuration), [Cron job pricing](https://vercel.com/docs/schedules/cron-jobs/usage-and-pricing).

## Deployment provisioning outcome

The connected Vercel Hobby team has a private Blob store named `hopexai-workspaces`, in `iad1`, attached to project `hopexfreeai-ptkl`. Vercel reports the store as available and has provisioned the `BLOB_READ_WRITE_TOKEN` environment binding for production, preview, and development; no credential value is reproduced here. This resolves the storage-binding prerequisite, subject to a real deployed SDK read/write test.

## Remaining limitations

The API upload path remains subject to Vercel's Function body limit (currently enforced at approximately 4 MB by this app); larger uploads need a verified direct-to-Blob upload-token implementation. Workspace deletion on page refresh/close remains best-effort. The scheduled sweep is approximate, due to Hobby's 15-minute cadence and jitter, and Blob operations/deletion consume the team's shared quotas. No client upload authorization/token flow is considered complete until it is tested against a private store and workspace isolation.
