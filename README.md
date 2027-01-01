# Duo Hub

A private, single-user Progressive Web App for a foldable phone Home Screen. It shows **Today**, **Reminders**, **Workouts**, **Schedule**, **Money**, and **Settings**. The static app reads `snapshot.json` and exercise images. A Pages worker adds a D1-backed API for reminders, notes, the sync queue, and small widget and calendar feeds.

![Duo Hub preview rendered with the sample snapshot](assets/preview.png)

`sample-snapshot.json` is **fake sample data** (schema version 2), including sample reminders, work agenda items, and glance details. Real personal or financial data must never be committed. A deploy injects the real snapshot from outside the repo.

Hosting is Cloudflare Pages (Direct Upload) behind Cloudflare Access.

## Features and views

- **Today**: date and day type, weather, the day's workout card, budget pace, At A Glance bullets with a detail sheet, reminders, course progress, and a Next up row. Weather can refresh from Open-Meteo.
- **Reminders**: a Today list, the work agenda, notes with nested bullets and a floating notes toolbar, an attachment viewer, and Add Files.
- Segment timers can play a chime through media audio. Sheets can be dismissed by swiping down. Tapping the current tab scrolls to the top.
- **Workouts**: workout detail with warm-up and cool-down moves, supersets, finishers, labeled prescriptions, cues, alternates, and exercise pictures.
- **Schedule**: today and the next days of timed blocks. Each block can have a short `title` and a longer `detail`; the detail opens on tap when folded and shows in the detail pane when unfolded.
- **Money**: overview analysis, net-worth history, budget lines, accounts (last four digits only), holdings, transactions, and upcoming bills.
- **Settings**: appearance (System / Light / Dark), haptics, text size, default tab, freshness stamps, a link to open Grok, and sign-out help.
- Layout switches by width and orientation, not by detecting the fold:
  - Folded outer display, and unfolded landscape: a compact Liquid Glass rail on the right edge.
  - Unfolded portrait: a compact horizontal Liquid Glass tab bar at the bottom.
  - Landscape at 700 CSS px and up: each tab uses its own list-detail split.
- Safe-area insets, `viewport-fit=cover`, and `100dvh` support the outer and inner displays in both orientations.
- Follows `prefers-color-scheme` unless overridden in Settings.
- If the snapshot is older than 12 hours a subtle banner appears; after 24 hours it turns amber.
- If the snapshot request is redirected to a login page, the app shows a **Sign in again** screen.
- Snapshot schema version 2 adds the newer Today, workout, schedule-detail, and Money fields, including `block.detailSections`, `exercise.restSeconds`, `netWorthPoint.estimated`, and `today.glanceItems`. Version 1 snapshots still load.


## Architecture

- **Pages app**: Vite build of the static shell, plus `dist/_worker.js` for `/api/*`.
- **D1**: migrations `0001` through `0004` store notes, agenda edits, reminder checks, the sync outbox, reminder creations, and the latest reminders and calendar snapshots. See [docs/api-and-d1.md](docs/api-and-d1.md).
- **Queue API**: `GET /api/queue/pending` and `POST /api/queue/ack` let the Mac helper apply reminder changes.
- **Snapshot endpoints**: `PUT /api/queue/reminders-snapshot` and `PUT /api/queue/calendar-snapshot` store the latest device snapshots.
- **Widget**: [`widget/`](widget/) is a Scriptable Home Screen widget. It reads `/api/widget.json` with its own Access service token.
- **Mac helper**: [`mac-helper/`](mac-helper/) syncs Apple Reminders and uploads calendar snapshots.
- **Access**: the site and API stay behind Cloudflare Access. Deployment identifiers are environment variables, not source. Placeholders are in [`.env.example`](.env.example).

## Local development

Requires Node.js 20 or newer.

```bash
npm install
npm run icons     # regenerate the PWA icons (already committed)
npm run dev
```

The dev server serves `sample-snapshot.json` at `/snapshot.json`.

```bash
npm test          # unit tests, including a JSON Schema check of the sample
npm run build     # type-check and build to dist/
npm run screenshots
npm run test:e2e   # Playwright end-to-end tests against the sample build
```

To preview a different snapshot locally, serve it yourself at `/snapshot.json`; never copy a real snapshot into the repo.

## Snapshot

See [docs/snapshot-schema.md](docs/snapshot-schema.md) and [schema/snapshot.schema.json](schema/snapshot.schema.json).

The app validates the snapshot at load and fails soft: usable sections still render, and a banner notes skipped fields.

### Feeding it a snapshot

1. Build a `snapshot.json` that matches the schema, and keep it **outside** this repo.
2. Optionally validate and stage it with the images:

   ```bash
   python3 scripts/export_snapshot.py --snapshot "$DUO_HUB_SNAPSHOT" --assets "$DUO_HUB_ASSETS" --out staged-snapshot
   ```

   `staged-snapshot/` is git-ignored. Install `jsonschema` for full schema validation; without it the script runs a basic structural check.
   To fill the optional schedule `title` and `detail` fields on a snapshot that only has `label`, run the generic helper:

   ```bash
   python3 scripts/schedule_details.py --snapshot staged-snapshot/snapshot.json --out staged-snapshot/snapshot.json
   ```

   It derives a short title from each label, uses the label as the detail, and removes "details below" style references. An optional `--details` JSON file can supply titles and details per block.
3. Deploy it with `scripts/deploy.sh` or `scripts/publish.sh` (below). Both copy the snapshot into the upload as `snapshot.json` and the images into `img/`.

## One-time Cloudflare setup

Use placeholders from [`.env.example`](.env.example). Never put real IDs, team names, emails, or tokens in the repo.

Do this before the first deploy that contains real data. A Pages site is public at `https://<CF_PAGES_PROJECT>.pages.dev` until Access covers that hostname.

1. Create a Cloudflare account and open the dashboard.
2. Create a Pages project (`CF_PAGES_PROJECT`) that uses **Direct Upload** (not Git integration):
   - Workers & Pages → Create → Pages → Upload assets, or
   - `npx wrangler pages project create "$CF_PAGES_PROJECT" --production-branch main`
   - Direct Upload projects cannot later switch to Git integration.
3. Create an API token with **Account → Cloudflare Pages → Edit**. Keep the token and the account ID (`CF_ACCOUNT_ID`) out of the repo. Deploy reads `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` from the environment.
4. Open **Zero Trust** (Cloudflare One) and start the **Free** plan. Choose a team name. The login host becomes `<ACCESS_TEAM_DOMAIN>` (`<team>.cloudflareaccess.com`).
5. Add the one-time PIN login method, because new Zero Trust organizations do not enable it automatically:
   - Zero Trust → Integrations → Identity providers → Add new identity provider → **One-time PIN**.
6. Protect preview deployments:
   - Pages project → Settings → General → **Enable access policy**.
   - This toggle covers preview hosts such as `<hash>.<CF_PAGES_PROJECT>.pages.dev` only. It does **not** cover production `<CF_PAGES_PROJECT>.pages.dev`.
7. Protect the production `pages.dev` hostname, following Cloudflare Pages known issues:
   - On the Pages project, select **Manage** on the Access policy.
   - Zero Trust → Access controls → Applications → select the project → Configure.
   - Under Public hostname, delete the wildcard `*` from the Subdomain field and Save. Change the application name if the dashboard reports a conflict.
   - Return to Pages → Settings → General and select **Enable access policy** again so previews stay protected.
   - Confirm two Access applications exist: one for `<CF_PAGES_PROJECT>.pages.dev` and one for `*.<CF_PAGES_PROJECT>.pages.dev`.
8. Edit each Access application:
   - Session duration: choose a long session (for example 1 month) so the Home Screen app stays signed in.
   - Cookie SameSite: leave **None** or **Lax**. **Strict** can cause redirect loops.
   - Add an **Allow** policy: Include → Emails → `<ALLOWED_EMAIL>`, the owner's single email address.
   - Enable **One-time PIN** as an allowed identity provider.
   - Do not add a Bypass or Everyone policy.
9. If you later add a custom domain, create a separate self-hosted Access application for that hostname and apply the same one-email Allow policy. Protecting only the custom domain leaves `pages.dev` as another route to the same files.
10. Sign-in on the phone: open the site, enter the allowed email, then enter the PIN from Cloudflare's notification email. The PIN expires after 10 minutes.

## Deploy

The deploy machine needs the Cloudflare token, the real snapshot, and the real images.

```bash
export CLOUDFLARE_API_TOKEN=...          # never commit
export CLOUDFLARE_ACCOUNT_ID=...         # CF_ACCOUNT_ID
export CLOUDFLARE_PAGES_PROJECT=your-pages-project
export DUO_HUB_URL=https://your-pages-project.pages.dev

scripts/deploy.sh --snapshot /path/outside/repo/snapshot.json --assets /path/outside/repo/img
```

`--dist /path/to/dist` uploads a prebuilt folder and skips the local build. The script copies the snapshot and images into a staging folder and runs `wrangler pages deploy`. It refuses the committed sample snapshot.

`scripts/publish.sh` wraps the deploy with safety checks:

1. Pre-check: the production and latest preview hostnames must redirect to Cloudflare Access. If not, it stops before uploading anything real.
2. Deploy the app with the real snapshot (`DUO_HUB_SNAPSHOT`) and images (`DUO_HUB_ASSETS`).
3. Post-check the same URLs. If anything is exposed, it redeploys the sample-only build and exits with an error.

## Post-deploy check

An unauthenticated request must be redirected to Access login. The script expects HTTP 302 or 403 and a `cloudflareaccess.com` login URL:

```bash
scripts/check-access.sh https://your-pages-project.pages.dev
```

A `200` means the site is public. Stop and fix Access before uploading real data.

Also open `/snapshot.json` and one image URL in a private window and confirm the same login gate.

## Home Screen install and Access session

1. On the iPhone, open the production URL in Safari, complete the email PIN login, then Share → Add to Home Screen.
2. The Access cookie (`CF_Authorization`) must be present for the installed standalone app. Test login once on the phone before relying on it.
3. If the snapshot fetch returns a redirect or HTML login page, Duo Hub shows a **Sign in again** screen. Use **Sign in again** first. If the Home Screen app cannot finish Access login in its own view, use **Open in Safari to finish login**, complete the PIN in Safari, then return to the Home Screen app.

## Privacy

- Commit only `sample-snapshot.json`.
- Accounts show last-4 digits only.
- Do not put API tokens, account IDs, Access team domains, email addresses, or a real snapshot in git.

## License

[MIT](LICENSE)
