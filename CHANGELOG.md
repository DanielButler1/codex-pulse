# Changelog

## 0.0.45-beta

- Token usage is indexed every 15 minutes on its own. It used to run only during the leaderboard sync, so when leaderboard registration failed, Codex Pulse stopped recording usage altogether.
- Read Codex's compressed rollouts (`.jsonl.zst`). Usage is no longer dropped when Codex compresses an older session, and a session is counted once while both copies exist.
- One unreadable rollout no longer stops indexing of all the others.
- Resumed sessions whose token counter restarts lower are no longer counted again as the counter climbs back; some sessions were counted many times over. Existing rollups are rebuilt.
- Leaderboard sync works again. The leaderboard account ID depended on the order of claims in the Codex access token; when that order changed, every registration failed. Claims are now picked in a fixed order.

## 0.0.44-beta

- Codex auto-review costs nothing from 6 October 2026, when it became free with ChatGPT sign-in. Earlier auto-review tokens are priced as the model running it: GPT-5.4, GPT-5.6 Luna from 30 July 2026, and GPT-6 Luna from 22 September 2026. Existing rollups are rebuilt.
- Price usage at the rates in force when the tokens were used.

## 0.0.43-beta

- Price indexed rollout tokens with the same current OpenAI API rates as the rest of the app. The rollout index had its own older table, so GPT-6 models fell back to a generic rate and GPT-5.6 Sol, Terra, and Luna used outdated rates; existing rollups are rebuilt at the new rates.
- Added API cost estimates for GPT-5.1, GPT-5.1 Codex Max and Mini, GPT-5 Codex, GPT-5 Mini and Nano, GPT-5.4 Nano, and Codex auto-review.
- Match model IDs on whole name segments, so a newer release such as GPT-5.7 uses the generic rate instead of an older model's.

## 0.0.42-beta

- Label output rates explicitly as tps (tokens per second) in the chart, tooltip, summary, and observations table.

## 0.0.41-beta

- Simplified Usage information with a compact summary and a clearer chart.
- Added model toggles and expandable daily observations and timing notes.
- Display long generation durations in hours.
- Use stable chart keys so model names containing dots render correctly.

## 0.0.40-beta

- Added GPT-6.1 Sol API cost estimates with its current standard input, cached-input, and output rates.

## 0.0.39-beta

- Added GPT-6 Sol and Luna API cost estimates using OpenAI's current standard rates.

## 0.0.38-beta

- Show Target, Actual, and Trajectory values together in the pace chart tooltip at the hovered timestamp.
- Interpolate values between independent chart samples so the tooltip remains complete across flat target periods.

## 0.0.37-beta

- Added Usage information with rough daily output-token throughput, response timing percentiles, and per-model comparisons from local rollout logs.

## 0.0.36-beta

- Kept the pace target and projected trajectory independent when the trajectory reaches zero before reset.
- Preserved configured reduced-usage and no-usage target periods across the full reset window.

## 0.0.35-beta

- Ignored scheduled downtime and reduced usage when projecting toward a custom reset time, including pace guidance and limit-hit forecasts.
- Kept saved schedules active for weekly and manual-credit resets and restored them when a custom reset expires.

## 0.0.34-beta

- Removed extra vertical padding around animated usage percentages to restore compact cards and number rows.

## 0.0.33-beta

- Fixed overlapping usage percentages by updating Electron to support NumberFlow's CSS layout and animation functions.
- Added a renderer-runtime compatibility check to Windows and macOS CI.

## 0.0.32-beta

- Animated usage-limit percentages in the header cards and main remaining-capacity panel with NumberFlow.
- Preserved whole-number rounding and respected reduced-motion preferences.

## 0.0.31-beta

- Added recurring no-usage and reduced-usage schedules for sleep, work, travel, and other low-use periods.
- Adjusted weekly targets, suggested pace, trajectory, and limit-hit forecasts around scheduled availability.
- Added support for overnight and overlapping periods in the computer's local timezone.

## 0.0.30-beta

- Added GPT-6 Astra API cost estimates and refreshed GPT-5.6 Sol, Terra, and Luna pricing.

## 0.0.23-beta

- Stopped attributing replayed rollout token counts that precede the first turn context to the unknown model.
- Rebuilt cached model usage rollups so resumed Codex Desktop sessions no longer double-count replayed history.

## 0.0.20-beta

- Preserved historical usage snapshots when migrating from the legacy model-usage cache schema.
- Published deterministic beta-channel manifest aliases for desktop auto-updates.

## 0.0.19-beta

- Fixed beta update discovery by publishing channel-specific update manifests.
- Show the dashboard after normal and updater relaunches while keeping login launches hidden.

## 0.0.18-beta

- Added a dedicated Usage efficiency tab with observed tokens per weekly usage percentage and projected weekly token capacity.
- Moved model usage into its own tab and persisted custom projection reset targets until they expire.
- Added versioned incremental SQLite rollups for faster, memory-efficient long-term model usage and heatmap queries.

## 0.0.17-beta

- Fixed custom projection reset datetimes falling back to the weekly reset instead of updating the graph.

## 0.0.16-beta

- Added a custom reset date/time option for the projection graph.
- Kept custom projection resets isolated from the reported rate-limit reset card.

## 0.0.15-beta

- Added a graph-only projection reset selector for the default weekly reset or next available manual reset.
- Kept the reported rate-limit reset card unchanged when adjusting the projection horizon.
- Kept model-usage period switching available while usage data loads.
- Restored launch-time historical processing so the dashboard does not wait for a database backfill.

## 0.0.14-beta

- Redesigned the weekly limit graph around remaining capacity, target pace, actual usage, and a forward trajectory.
- Added On pace, Speed up, and Slow down states based on remaining capacity versus the target pace.
- Added hourly trajectory points with precise hover timestamps, and simplified the chart by removing x-axis labels and the historical momentum line.

## 0.0.12-beta

- Added token-share percentages for every model in the model usage table.
- Added cost-weighted estimated limit use per model for the current rate-limit period and longer tracked ranges.
- Aggregate confirmed weekly-limit increases across resets for multi-period estimates.

## 0.0.11-beta

- Require three consecutive readings before accepting a material overall usage drop as a limit reset.
- Ignore historical one- and two-sample drops that immediately recover when drawing charts and calculating burn rates.
- Keep legitimate readings that raise overall usage, even if one individual limit falls.
- Use explicit installer filenames that match auto-update manifests.

## 0.0.10-beta

- Fixed the Refresh now action crashing the app when a usage provider fails unexpectedly.
- Coalesced overlapping scheduled and manual usage polls to avoid concurrent refresh failures.
- Made reset-credit requests recover cleanly after rejected fetches.
- Added API cost estimates for GPT-5.6 Sol, Terra, and Luna, including cached-input pricing.

## 0.0.9-beta

- Added a Resets section that shows available Codex reset credits, including grant and expiry datetimes.
- Added a main-process reset-credit fetcher for the Codex backend endpoint with IPC support for the renderer.
- Fixed Codex auth token selection so backend requests prefer `access_token` over `id_token`.
- Kept failed reset-credit fetches out of the cache so a transient auth/backend error can recover on refresh.
