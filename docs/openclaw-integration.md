# Historical WeChat OpenClaw/iLink data

V2 retires the WeChat account binding and QR-code endpoints, the administrator switch and the reconciliation worker. Launching the V2 service leaves historical accounts, messages and scoped memory in PostgreSQL. Those records retain their original attribution and access restrictions. Existing membership records do not start polling.

See [runtime defaults](runtime-configuration.md) and [memory isolation](memory.md) before migration. Keep historical credentials and private messages out of reports, tickets and repository files.
