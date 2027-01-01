# API, D1, widget, and Mac helper

Duo Hub is a Cloudflare Pages app. Static files come from the build output. Requests under `/api/*` are handled by the Pages Advanced Mode worker in `worker/`, bundled to `dist/_worker.js`. `public/_routes.json` sends `/api/*` to that worker.

The worker expects a D1 binding named `DB`. [`wrangler.toml`](../wrangler.toml) uses a placeholder:

```toml
database_id = "<D1_DATABASE_ID>"
```

Replace the placeholder only in your own deployment settings. Do not commit a real database ID.

## Migrations

Apply the SQL files in `migrations/` in order:

| File | Tables |
|---|---|
| `0001_reminders.sql` | Work notes and note photos, manual agenda items, agenda overrides, reminder checks, and the sync outbox. |
| `0002_reminder_create.sql` | Rebuilds the outbox and adds reminder creations. The `INSERT` copies existing outbox rows during that rebuild; it does not seed personal data. |
| `0003_reminders_snapshot.sql` | Latest reminders snapshot uploaded by the Mac helper. |
| `0004_calendar_snapshot.sql` | Latest calendar snapshot uploaded by the Mac helper. |

These migrations contain schema only.

## Queue API

The Mac helper talks to the queue with a dedicated Access service token. The worker keeps that token on queue routes and keeps the widget token on `/api/widget.json`.

- `GET /api/queue/pending?kind=all|notion|reminders` — pending sync items, including reminder completion changes and reminder creations.
- `POST /api/queue/ack` — acknowledge applied items.
- `PUT /api/queue/reminders-snapshot` — store the current reminders snapshot.
- `PUT /api/queue/calendar-snapshot` — store today's and tomorrow's calendar snapshot.

Other signed-in routes include `/api/state`, notes, agenda edits, reminder creation, and `/api/health`.

Creating a reminder is described in [reminder-creation.md](reminder-creation.md).

## Access environment variables

The public worker does not contain deployment identifiers. Set these on the Pages project:

| Variable | Purpose |
|---|---|
| `ACCESS_TEAM_DOMAIN` | Your Zero Trust team login host, `https://<ACCESS_TEAM_DOMAIN>`. |
| `WIDGET_ACCESS_AUD` | Audience tag of the widget Access application. |
| `WIDGET_CLIENT_ID` | Client ID of the widget service token. Not the secret. |
| `BOX_SYNC_CLIENT_ID` | Client ID of the Mac helper service token. Not the secret. |
| `ALLOWED_EMAIL` | The single owner email allowed to open the hub. |

If the team domain or widget audience is missing, the widget endpoint refuses requests.

## Widget

See [`widget/SETUP.md`](../widget/SETUP.md) and [`widget/DESIGN.md`](../widget/DESIGN.md). Set `HUB_URL` in `widget/Duo Hub.js` to your Pages URL. Credentials stay in a private file or the Scriptable Keychain.

## Mac helper

See [`mac-helper/README.md`](../mac-helper/README.md). Set `DUO_HUB_URL` or `~/.config/duo-hub/config.json`. Credentials are read at runtime from `~/.config/duo-hub/box-sync-credentials.json` and are not part of this repository.
