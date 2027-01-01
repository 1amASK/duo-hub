Before installing, set `HUB_URL` in `Duo Hub.js` to your Pages production URL.

# Set Up The Duo Hub Widget

1. Install the free **Scriptable** app from the App Store.
2. Put `Duo Hub.js` and `duo-hub-widget-credentials.json` in iCloud Drive, in the **Scriptable** folder. The credentials file holds the widget Client ID and Client Secret. Don't paste those into chat or email.
3. Open **Duo Hub.js**, copy all of its text, and paste it into a new script using the **+** button in Scriptable. Rename the script **Duo Hub**. The script itself contains no password.
4. Run **Duo Hub** in Scriptable. It reads the credentials file from iCloud. If the file is missing, it asks for the Client ID and Client Secret and can save them in the Keychain. Allow network access if Scriptable asks. Check the preview.
5. Touch and hold an empty area of the Home Screen, tap **Edit**, then **Add Widget**. Choose **Scriptable**, swipe to the **Large** size, and tap **Add Widget**.
6. Touch and hold the new widget, tap **Edit Widget**, and set **Script** to **Duo Hub**. Leave **Parameter** empty.
7. Check it once in light mode and once with your dark or tinted Home Screen. It switches automatically. Tap it and confirm it runs the **Open Hub** shortcut (see below).

## Opening The Hub

1. In Apple **Shortcuts**, create a shortcut named **Open Hub**.
2. Add an **Open URLs** action and set the URL to `webapp://<your-pages-host>`.
3. Tapping the widget uses `shortcuts://run-shortcut?name=Open%20Hub`, which runs that shortcut and opens the installed Home Screen web app.
4. If tapping doesn't open the hub, run **Duo Hub** once in Scriptable, or edit the widget and set **When Interacting** to **Open URL** with `shortcuts://run-shortcut?name=Open%20Hub`.

## Refresh Schedule

The widget requests a refresh every hour, plus at 12:05 AM, 4:30 AM, 7:05 AM, and 10:05 PM PT, whichever comes first. iOS controls background refresh timing, so updates may sometimes be late.

## Later Changes

- Run **Duo Hub** in Scriptable to preview both appearances or disconnect.
- Rotate the widget service token on your own schedule. Replace `duo-hub-widget-credentials.json` after the token is rotated.
- If your phone is lost, delete the **duo-hub-widget** service token in Cloudflare under Zero Trust, Access controls, Service credentials, Service Tokens.
