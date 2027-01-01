# Snapshot schema (version 1)

Duo Hub reads one JSON file, `snapshot.json`, plus exercise images under `img/`. The committed file [`sample-snapshot.json`](../sample-snapshot.json) is fake sample data for local development and screenshots. The real snapshot is injected at deploy time and must never be committed.

Machine-readable schema: [`schema/snapshot.schema.json`](../schema/snapshot.schema.json) (JSON Schema draft 2020-12). The runtime validator lives in [`src/validate.ts`](../src/validate.ts).

All civil times are interpreted in `America/Los_Angeles`. `generatedAt` is an ISO-8601 timestamp.

## Top level

| Field | Type | Required | Meaning |
|---|---|---|---|
| `schemaVersion` | integer, `1` | yes | Snapshot schema version. |
| `generatedAt` | date-time string | yes | When the snapshot was built. Every screen shows an Updated stamp from this value. |
| `timezone` | `"America/Los_Angeles"` | no | If present, must be `America/Los_Angeles`. |
| `today` | object | yes | Today's date, day type, and workout. |
| `schedule` | object | yes | Day list with timed blocks. |
| `money` | object | yes | Month pace, budget lines, accounts, recurring bills. |
| `config` | object | yes | `chatUrl`: Chat button URL, empty string when unset. |

Unknown top-level or nested properties are rejected by the schema (`additionalProperties: false`).

## `today`

| Field | Type | Required | Meaning |
|---|---|---|---|
| `date` | `YYYY-MM-DD` | yes | Today's date. |
| `dayType` | string | yes | Short label such as `Day off` or `Work day`. |
| `note` | string | no | Holiday or day note shown next to the Updated stamp. |
| `workout` | object | yes | See below. |

### `today.workout`

| Field | Type | Required | Meaning |
|---|---|---|---|
| `name` | string | yes | Workout name. |
| `window` | string | yes | Display window, e.g. `07:15–08:00`. |
| `focus` | string | yes | Short focus line. |
| `chips` | array of `{ label, value }` | yes | Already-labeled summary chips. |
| `warmup`, `cooldown`, `sourceNote` | string | no | Optional display strings. |
| `supersets` | array | yes | Superset groups. |

Each superset has `title` (string), `rounds` (integer ≥ 1), `restSec` (integer ≥ 0), and `exercises` (array).

Each exercise has:

- `name` — string, required
- `lines` — array of at least one labeled prescription string, required
- `image` — relative path under `img/`, or `null` when there is no picture
- `alt` — optional labeled alternate movement, or `null`

Numbers must already be labeled in the snapshot, for example `Sets: 3 · Reps: 8`. The app does not invent shorthand such as `3x8`.

## `schedule.days[]`

| Field | Type | Required | Meaning |
|---|---|---|---|
| `date` | `YYYY-MM-DD` | yes | Day of the blocks. |
| `blocks` | array | yes | Timed blocks. |

Each block:

| Field | Type | Required | Meaning |
|---|---|---|---|
| `start` | `HH:MM` (24-hour) | yes | Start time. |
| `end` | `HH:MM` or `null` | no | End time. Omit or `null` for a point-in-time marker such as Wake. |
| `label` | string | yes | Display label. |
| `kind` | string | no | Category: `workout`, `meal`, `rest`, `sleep`, `other`. |

A block with no `end` is struck through once the current Pacific time reaches `start`. A block with an `end` is struck through once Pacific time reaches `end`. The current block, or the next upcoming block if none is in progress, is highlighted.

## `money`

| Field | Type | Required | Meaning |
|---|---|---|---|
| `month` | `YYYY-MM` | yes | Budget month. |
| `updatedAt` | date-time | no | Finance refresh timestamp. |
| `spent` | number | yes | Spent so far this month. |
| `target` | number > 0 | yes | Monthly spending target. |
| `cap` | number > 0 | yes | Hard monthly cap. |
| `projected` | number | yes | Projected month-end spend. |
| `paceStatus` | `on_track`, `watch`, or `over` | yes | Pace status. |
| `paceLabel`, `paceDetail` | string | no | Display strings for the pace card. |
| `dayOfMonth` | integer 1–31 | no | Day of month. |
| `daysInMonth` | integer 28–31 | no | Days in the month. |
| `recurringMonthly` | number | no | Monthly total of recurring bills. |
| `lines` | array | yes | Budget lines: `{ name, spent, budget }`. |
| `accounts` | array | yes | Accounts: `{ label, last4, balance, asOf }`. `last4` is exactly four digits or `null`. Full account numbers are rejected. `asOf` is an optional date or label. |
| `recurring` | array | yes | Bills: `{ name, amount, cadence, approx? }`, cadence `weekly`, `monthly`, or `yearly`. |

## `config`

| Field | Type | Required | Meaning |
|---|---|---|---|
| `chatUrl` | string | yes | URL opened by the Chat tab. Empty string when unset. |

## Sample

The sample snapshot uses invented values only: a sample workout, a generic week, and placeholder accounts with last-4 values `0001`–`0003`. Use it as a template, and keep any real snapshot outside the repository.

## Load behavior

The app validates the snapshot on load. Missing or invalid fields are skipped when the rest of a section can still be shown, and a banner notes that some fields were skipped. If the file is not JSON, or required sections are missing, the app fails soft with an error screen instead of crashing.
