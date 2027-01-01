# Snapshot schema (version 2)

Later version 2 additions include `today.glanceItems`, optional `reminders` and `work` sections, `block.detailSections`, `exercise.restSeconds`, and `netWorthPoint.estimated`. The committed sample includes invented examples of the reminders, work agenda, and glance details.

Duo Hub reads one JSON file, `snapshot.json`, plus exercise images under `img/`. The committed file `sample-snapshot.json` is **invented sample data** for local development and screenshots. The real snapshot is injected at deploy time and must never be committed.

Schema file: [`schema/snapshot.schema.json`](../schema/snapshot.schema.json)

All civil times are interpreted in `America/Los_Angeles`. `generatedAt` is an ISO-8601 timestamp.

The app accepts `schemaVersion` 1 or 2. Version 2 adds the fields below. If a v2 field is missing, that section stays hidden and the rest of the screen still renders.

## Top level

| Field | Meaning |
|---|---|
| `schemaVersion` | `1` or `2`. New snapshots should use `2`. |
| `generatedAt` | When the snapshot was built. Every screen shows an Updated stamp from this value. |
| `timezone` | Optional. If present, `America/Los_Angeles`. |
| `freshness` | Optional last-updated stamps for workout, schedule, money, and TSP. |
| `today` | Today's date, day type, workout, and optional glance, Coursera, reminders, and weather. |
| `schedule` | Day list with timed blocks. |
| `money` | Month pace, budget lines, accounts, recurring bills, and optional v2 money fields. |
| `config.chatUrl` | Legacy field. Settings opens Grok at `https://grok.com/`. |

## `today`

- `date` — `YYYY-MM-DD`
- `dayType` — short label such as `Sample day`
- `note` — optional day note
- `glance` — optional summary paragraph
- `weather` — optional `{ high, low, summary, hourly? }`. Each hourly item is `{ time, temp, summary? }`.
- `coursera` — optional `{ course, percent, module, nextLesson, challenges[], note }`. Each challenge is a string or `{ title, due }`. A due date before the snapshot date is shown as Overdue.
- `reminders[]` — strings or `{ title, detail, kind }`
- `workout.name`, `window`, `focus`
- `workout.chips[]` — `{ label, value }` pairs, already labeled
- `workout.order`, `equipment`, `notes[]`, `badDay`, `sourceNote` — optional
- `workout.warmup` / `workout.cooldown` — a time string, or `{ title, time, moves[] }`
- `workout.supersets[]` — `title`, `rounds`, `restSec`, `exercises[]`
- `workout.finishers[]` — optional extra exercises
- each exercise: `name`, `image` (relative path or `null`), `lines[]` (labeled prescriptions), `alt`, `rest`, `tempo`, `alternatives[]`, `pictureNote`, `cues` (`setup`, `move`, `avoid`)

Numbers must already be labeled in the snapshot, for example `Sets: 3 · Reps: 8`. The app does not invent shorthand such as `3x8`.

## `schedule.days[]`

- `date`
- `blocks[]` — `start` (`HH:MM`), optional `end`, `label`, optional `title`, optional `detail`, optional `kind`
- `title` — optional short list title, a few words. The schedule list and Today's Next up row show this.
- `detail` — optional long description. Folded Schedule shows it only after the row is tapped. Unfolded Schedule shows it in the right detail pane.
- If `title` is missing, the app derives a short title from `label`: the text before the first ` · `, `:`, or ` - `, capped at about 24 characters. The full `label` is used as the detail when `detail` is also missing.

A block with no `end` is a point-in-time marker. It is struck through once the current Pacific time reaches `start`. A block with an `end` is struck through once Pacific time reaches `end`. The current block, or the next upcoming block if none is in progress, is highlighted.

## `money`

Required v1 fields:

- `month` — `YYYY-MM`
- `updatedAt` — optional finance refresh timestamp
- `spent`, `target`, `cap`, `projected`
- `paceStatus` — `on_track`, `watch`, or `over`
- `paceLabel`, `paceDetail` — optional display strings
- `dayOfMonth`, `daysInMonth`, `recurringMonthly` — optional
- `lines[]` — `{ name, spent, budget }`
- `accounts[]` — `{ label, last4, balance, asOf, group }`. `last4` is exactly four digits or `null`. Full account numbers are rejected.
- `recurring[]` — `{ name, amount, cadence, approx? }` with cadence `weekly`, `monthly`, or `yearly`. These feed the Upcoming view and the monthly recurring total. They are not listed on Accounts or in the analysis.

Optional v2 fields:

- `netWorth` — `{ value, delta, since, trendNote }`
- `history[]` — `{ date, value }` points for the net-worth graph. The graph plots the last 90 days, with month ticks. If the history covers fewer than 90 days, the available points sit on that 90-day axis and the caption reads `History since <first date>`.
- `assets`, `liabilities`
- `transactions[]` — `{ date, merchant, category, accountLast4, amount, pending }`. The Transactions view shows at most the 100 most recent rows.
- `bills[]` — `{ name, amount, due, cadence, estimated? }`. The Upcoming view groups these with any extra `recurring[]` items into Next 7 days, This month, and Later. Estimated items are labeled.
- `holdings[]` — `{ name, value, accountLast4 }`
- `tsp` — `{ balance, asOf, name?, label? }`. The Accounts retirement row uses `name` or `label`, otherwise `TSP`.
- `pace` — `{ status, projected, label, detail, previousClose }`

The Money Overview analysis is computed from the snapshot each time the screen renders. It uses the 90-day net-worth history, the current month's pace and category lines, the next 7 days of Upcoming bills, and the largest purchase this month. On the 1st it treats the month as a fresh start and can include last month's close. The analysis footer reads `Based on data from` the snapshot `generatedAt`.

## Load behavior

The app validates the snapshot on load. Missing or invalid fields are skipped when the rest of a section can still be shown, and a banner notes that some fields were skipped. If the file is not JSON, or required sections are missing, the app fails soft with an error screen instead of crashing.
