# Public service status

The user site exposes `/status` without requiring login or accepting the AI-use
notice. The sidebar links to this page on desktop and mobile. It displays network
reachability and latency for the paid and free pools, with independent seven-day
histories, alongside platform Token growth. Neither the page nor the API lists
node identities, node counts, models, providers, endpoints, credentials or
provider error messages.

## Reading a result

- `operational` means at least one origin returned HTTP response headers.
- `unavailable` means every tested origin timed out or failed to connect.
- `unknown` covers missing observations, pools without a usable target,
  interrupted checks and results older than twelve hours.

Latency measures elapsed time from the FateClaw backend to the upstream HTTP
response headers, including connection setup when needed. Model authorization,
inference and agent tools have their own availability. The history shows one
sampled result per six-hour window, with unknown status for missing windows.

Free `supply` independently reports `available`, `busy`, `exhausted`,
`disabled`, or `unknown`. `supply_checked_at` dates the capacity read. The client
expires capacity evidence after ten minutes and network observations after twelve
hours. Anonymous supply describes shared capacity.
See [Free model service](benefit-model-pool.md) for admission and quota ownership.

Network checks run at most once every six hours per pool on a shared schedule. Page visits and refreshes read saved results. The API-only startup serves existing results.

The token graph groups usage by UTC day. All-time totals reflect retained records and can decrease if records are removed. Hover over the counter to read the exact total while it animates.

## HTTP reference

The response identifies the measurement with `probe_kind: "http_head"`. Results contain `status`,
`checked_at`, `latency_ms`, `check_interval_seconds`, `stale_after_seconds` and up to
28 public history samples. These legacy top-level fields continue to describe paid
service. The additional `services` collection contains the independently scoped
paid and free sections. History starts at the first network check. Previous
inference observations age out under the existing seven-day retention rule.

The additional `token_usage` contains `total_tokens`, `today_tokens`, `updated_at`
and seven ascending `daily` points shaped as `{ date, tokens }`. It sums the
canonical recorded `daily_usage.total_tokens` across all accounts in one database
statement, includes zero-usage days and uses UTC dates, matching the existing
usage recorder. Stored totals remain authoritative even when they differ from the
input/output split. All-time totals include records older than the weekly window;
they reflect retained usage and can decrease when usage records are removed.
The public projection contains no account identifiers, message counts, balances
or per-user usage. It shares the existing status cache, rate limit and read-failure
handling.
