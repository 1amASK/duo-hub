# Duo Hub Large Widget Design

Scriptable is the Home Screen widget for Duo Hub. The server side lives in `worker/widget.ts`. The integration and access-plan sections below describe a generic setup; fill in your own hostnames and identifiers.

## Recommendation

Use the free **Scriptable** iOS app. A single JavaScript widget fetches a small, read-only `/api/widget.json` response using a dedicated Cloudflare Access service token. The endpoint remains behind Access.

**Fallback:** an open-source native WidgetKit app, compiled for free with Xcode on a Mac. It can use the same endpoint. If you do not want to install another app, a Shortcuts launcher can open Duo Hub immediately, but it cannot display this dashboard.

## Options

| Option | Findings |
|---|---|
| Native iOS PWA widget | No native WidgetKit widget for installed web apps was found in iOS 27 documentation. iOS web apps provide a Home Screen icon, notifications, and badges. iOS 27 added larger native widget sizes, but that does not give PWAs a widget API. |
| Scriptable | Free, supports large widgets, custom HTTP headers, system fonts, dynamic light/dark colors, Keychain, and tap URLs. No Mac or developer account needed. Updated in November 2026 according to search results. The host app is generally listed as proprietary; some directory pages incorrectly or inconsistently describe it as open source. The widget script itself is fully readable. |
| Apple Shortcuts | Free and built into iOS. Its widget mainly launches shortcuts. A shortcut can fetch data and show it after tapping, but it doesn't provide a continuously displayed custom dashboard. |
| Native WidgetKit | Best control and can be open source. Requires Xcode on the Mac. A free Personal Team expires after 7 days, so you would need to rebuild and reinstall weekly. Apple Developer Program costs $99/year. |

Scriptable conflicts slightly with the preference for open-source tools. It is still the practical free option because the only fully open alternatives require weekly reinstalling or a paid developer account. If you prefer to verify the whole app, use the native fallback.

## Size And Appearance

The layout targets the standard large 4 × 4 widget, about **334 × 354 pt**. iOS determines the actual widget size on the phone.

The script uses Apple system fonts and `Color.dynamic()` for every color. It does not use `Device.isUsingDarkAppearance()`, which Scriptable documents as unsupported in widgets. No appearance setting is needed.

Apple documents that tinted and clear Home Screens use accented rendering: iOS removes the widget's background, replaces it with the system material, tints content white, and preserves the opacity of transparent content. Opaque inner panels would therefore become white blocks behind white text. The draft uses low-opacity fills for inner panels, borders, dividers, and the unfilled budget bar in both light and dark palettes. Text is opaque. Warnings also use words and a "!" so they remain understandable without color.

Scriptable's documented API doesn't expose WidgetKit's rendering mode, so the same layout must work in every mode. The tinted mockup is an approximation based on Apple's description and must be checked on the phone.

Calculated contrast is at least 6.28:1 for text against the light, dark, and card background colors. White text in the tinted composite is about 16.7:1 against the inner panels. Clear mode depends on the wallpaper; iOS controls that background.

Scriptable cannot reproduce true live backdrop blur, so the light and dark versions approximate Liquid Glass with gradients, translucent panels, and borders.

## Data

`GET https://<your-pages-project>.pages.dev/api/widget.json`

Sample response (invented data, about 550 bytes):

```json
{
  "version": 1,
  "generatedAt": "2027-03-18T06:50:00-07:00",
  "date": "2027-03-18",
  "timezone": "America/Los_Angeles",
  "previousDay": false,
  "weather": {
    "summary": "Partly cloudy",
    "high": "68°",
    "low": "51°"
  },
  "budget": {
    "month": "2027-03",
    "previousMonth": false,
    "spent": 148,
    "target": 920,
    "cap": 1100,
    "projected": 260,
    "pace": "on_track",
    "targetBalance": {
      "left": 772,
      "over": 0
    },
    "capBalance": {
      "left": 952,
      "over": 0
    }
  },
  "atAGlance": [
    "Jump rope starts at 10 AM.",
    "Half a course module is planned for today.",
    "Return the library books this afternoon.",
    "Dinner plans start at 6 PM."
  ]
}
```

Mapping from `schema/snapshot.schema.json`:

- Weather: `today.weather.summary`, `.high`, `.low`. The snapshot has no separate current-temperature field.
- Budget: `money.spent`, `.target`, `.cap`, `.month`, and `money.pace` with fallback to `money.projected` and `money.paceStatus`. The endpoint copies the published snapshot values.
- The bar spans the cap. Its marker shows the target. If spending exceeds the cap, the scale expands and the bar is full.
- At A Glance: reuses `glanceBullets()` from `src/glance.ts`, which turns `today.glance` into short sentences. Up to four lines appear, separated by thin rules like the Money analysis.
- No accounts, last-four digits, transactions, merchants, net worth, email, or notes are copied. Free-text fields also drop items matching common email, phone, account, URL, and credential patterns. This filter is a backstop and cannot detect every personal detail.
- If the snapshot is from a previous Pacific day, weather and At A Glance are hidden and the widget says it is waiting for an update. A previous month's budget is labeled as such.
- The widget displays whole dollars to save space; positive or negative balance is determined before rounding.

## Refresh And Tap Behavior

A scheduled publish updates the hub at about 6:50 AM and 9:50 PM PT. The widget requests a refresh every hour, plus at 12:05 AM, 4:30 AM, 7:05 AM, and 10:05 PM PT, whichever comes first. iOS controls background refresh timing, so updates may sometimes be late.

Tapping the widget opens `shortcuts://run-shortcut?name=Open%20Hub`. The **Open Hub** shortcut opens `webapp://<your-pages-host>`, the installed Home Screen web app.

## Server Integration

Duo Hub uses an Advanced Mode worker, not a file-based `functions/` directory. Copy `worker-widget.ts` to `worker/widget.ts`, merge `WidgetEnv` into the existing `Env`, and dispatch before the existing handlers:

```ts
import { handleWidget, denyWidgetCredentialElsewhere, WIDGET_PATH } from "./widget";

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === WIDGET_PATH) return handleWidget(request, env);
    const denied = denyWidgetCredentialElsewhere(request, env);
    if (denied) return denied;
    // Existing handler continues here.
    ...
  },
};
```

The widget handler runs independently of D1. It reads the deployed `/snapshot.json` through the existing `ASSETS` binding, so scheduled publishes update the widget automatically without changing `export_snapshot.py`. The existing `/api/*` entry in `public/_routes.json` already covers the route. Do not publish a static `api/widget.json` file.

Only GET on the production hostname is accepted. The worker verifies the Access JWT signature, issuer, audience, and expiry, and accepts only the dedicated service Client ID or the configured owner email. Missing configuration fails closed. Responses are `private, no-store`, with no CORS permission.

Deploy the rebuilt `dist/_worker.js` together with the static assets. A later publish of an older bundle would restore the previous worker.

## Access Plan

Use separate service tokens for the widget and for the Mac helper, and rotate them on a schedule. Keep the root site and preview deployments behind their own Access applications, allowing only the owner.

1. Create a dedicated service token, **duo-hub-widget**, expiring after 90 days (2160 hours). Cloudflare displays the secret only once.
2. Create a separate self-hosted Access application for `<your-pages-project>.pages.dev/api/widget.json`, without wildcards. Cloudflare documents that the more specific path takes precedence and does not inherit the parent application's policies.
3. Add a **Service Auth** policy (`non_identity`) containing only that service token, plus an Allow policy for the owner email. Don't use Bypass.
4. Leave both existing Access applications unchanged. Don't attach the widget token to them, and don't apply the widget application to preview deployments.
5. Set the Pages production variables `ACCESS_TEAM_DOMAIN`, `WIDGET_ACCESS_AUD`, `WIDGET_CLIENT_ID`, `BOX_SYNC_CLIENT_ID`, and `ALLOWED_EMAIL` while preserving existing variables. The server never needs the widget's client secret.
6. If available, enable strict service token authentication so service tokens must send their headers on each request.

Creating service tokens through the API requires **Access: Service Tokens Write**, according to Cloudflare. That permission isn't among the listed permissions of the current deployment token. Create the token in the Cloudflare dashboard, or temporarily add that permission.


### Alternatives For Private Access

| Alternative | Assessment |
|---|---|
| Service Auth on the existing root application | Simpler, but the phone credential would pass Access for the entire site, including the full snapshot and sync APIs. Don't use it. |
| Copy the owner's browser Access cookie | Acts as the owner and grants access to the whole hub. The current session lasts 730 hours. Don't use it. |
| Public endpoint protected by a custom bearer token | Requires an Access bypass or public path and adds custom authentication. Weaker operationally. |
| Push data into Scriptable through Shortcuts | Avoids storing a fetch credential on the phone only if delivery itself doesn't need one. More moving parts and less reliable. |
| End-to-end encryption of a public file | Keeps content encrypted, but still requires a decryption key on the phone and makes ciphertext public. Unnecessary when Access can restrict the endpoint. |

### Storing The Secret On The Phone

The widget reads the Client ID and Client Secret from `duo-hub-widget-credentials.json` in Scriptable's iCloud folder, falling back to credentials entered inside Scriptable and saved with its Keychain API. They are not embedded in the script, widget parameter, or response cache. Keep the credentials file private. The script sends them only to the fixed HTTPS endpoint and refuses redirects.

The credential is still a bearer secret. Anyone who obtains it can read the widget summary until it expires or is revoked. Unlocking the phone gives the person holding it visual access to the widget. Scriptable doesn't document per-script isolation for its Keychain, so assume other scripts running in Scriptable could read the same entries; install only trusted scripts. Scriptable also provides no documented control over Keychain accessibility or synchronization. iOS backups may preserve app data depending on device settings.

Limit the damage by keeping the response minimal, rotating every 90 days, and deleting the service token in Cloudflare if the phone is lost. If the server denies access, the widget clears its cache. Offline cache is stored in Scriptable's local library directory, not iCloud, and lasts at most 24 hours. It is not separately encrypted by this script.

The widget is intended for the Home Screen. If added as a Lock Screen accessory widget, the script shows only "Duo Hub". An optional widget parameter `private` hides budget and At A Glance; it is only a privacy option and doesn't affect appearance.

## Verification Before Calling It Live

1. Without credentials, `/api/widget.json` must be blocked by Access.
2. With the widget token, GET `/api/widget.json` returns the small JSON.
3. With the same token, `/`, `/snapshot.json`, `/api/state`, `/api/queue/pending`, all write requests, and a preview deployment must be denied.
4. The owner's normal sign-in still opens Duo Hub.
5. Add `/api/widget.json` to the unauthenticated checks in `publish.sh`.
6. Check the widget on the phone in light, dark, tinted, and clear appearances, and confirm tapping opens `shortcuts://run-shortcut?name=Open%20Hub`, which opens the installed Home Screen web app through the **Open Hub** shortcut. A direct HTTPS URL opened from a widget may open in the browser instead.

Rollback: delete the widget service token first, remove the widget code in a later deployment, and remove the path-specific Access application only after the endpoint is gone or no longer authorized. Removing the specific application returns the path to the existing root protection.

## Local Checks

- Worker draft bundled and passed TypeScript checking.
- Local worker tests passed with signed test JWTs: valid access, missing or invalid tokens, wrong audience, expiry, methods, preview host, missing configuration, cross-route denial, filtering, and stale days.
- The widget script ran against a mock Scriptable API: successful fetch, offline cache, denied access, redirect blocking, Lock Screen privacy, private mode, missing credentials, and day change.
- Mockups were rendered from the widget tree produced by that script and visually checked. They use Inter on Linux; the phone will use the Apple system font.

Regenerate mockups with `node render-mockups.mjs` followed by `python3 finish-composites.py`. Run the worker tests only after bundling `worker-widget.ts` with the current `src/glance.ts` as `/tmp/widget-check/widget.mjs`.

Home-screen screenshots and composites are not included in this repository.

## Files

- `Duo Hub.js`: complete Scriptable widget. Set `HUB_URL` before installing it.
- `widget.sample.json`: invented sample response.
- `SETUP.md`: phone setup guide.
- The live widget endpoint is `worker/widget.ts` in this repository.

## Sources

- [Scriptable ListWidget](https://scriptable.app/docs/reference/listwidget/)
- [Scriptable Keychain](https://scriptable.app/docs/reference/keychain/)
- [Scriptable Request](https://scriptable.app/docs/reference/request/)
- [Scriptable Color](https://scriptable.app/docs/reference/color/)
- [Apple: accented rendering and Liquid Glass](https://developer.apple.com/documentation/widgetkit/optimizing-your-widget-for-accented-rendering-mode-and-liquid-glass)
- [Cloudflare service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)
- [Cloudflare Access application paths](https://developers.cloudflare.com/cloudflare-one/access-controls/policies/app-paths/)
- [Apple Shortcuts widgets](https://support.apple.com/guide/shortcuts/run-shortcuts-from-the-home-screen-widget-apd029b36d05/ios)
- [PWAs on iOS](https://progressivewebapps.com/platforms/ios-safari/)
