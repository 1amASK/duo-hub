// Duo Hub — Large Home Screen Widget for Scriptable
// Name this script "Duo Hub". No credentials are stored in this file.
// Credentials are read from duo-hub-widget-credentials.json in Scriptable's iCloud folder,
// falling back to credentials saved in Scriptable's Keychain.

// Set this to your own Pages production URL before installing the script.
const HUB_URL = "https://your-pages-project.pages.dev";
// Tapping runs the "Open Hub" shortcut, which opens webapp://<your-pages-host> (the installed Home Screen web app, not Safari).
const OPEN_URL = "shortcuts://run-shortcut?name=Open%20Hub";
const WIDGET_URL = HUB_URL + "/api/widget.json";
const ID_KEY = "duo-hub-widget-client-id";
const SECRET_KEY = "duo-hub-widget-client-secret";
const HOUR = 60 * 60 * 1000;

// [light, dark, light opacity, dark opacity]
// Tinted and clear Home Screens turn opaque content white and preserve opacity.
// Inner panels, borders, dividers and the empty bar therefore use low-opacity
// dynamic colors in both appearances, so they never become solid white blocks.
const PALETTE = {
  bg1:   ["#DCE7FA", "#17171A", 1, 1],
  bg2:   ["#ECE6F7", "#101012", 1, 1],
  bg3:   ["#F6EDEE", "#0A0A0B", 1, 1],
  card:  ["#FFFFFF", "#FFFFFF", 0.08, 0.07],
  edge:  ["#000000", "#FFFFFF", 0.16, 0.25],
  text:  ["#111318", "#FFFFFF", 1, 1],
  sub:   ["#333A46", "#E0E0E3", 1, 1],
  blue:  ["#004CB3", "#91C2FF", 1, 1],
  green: ["#0E5824", "#72E49C", 1, 1],
  orange:["#793800", "#FFC56F", 1, 1],
  red:   ["#A3130D", "#FFAAA5", 1, 1],
  sep:   ["#000000", "#FFFFFF", 0.15, 0.22],
  track: ["#000000", "#FFFFFF", 0.16, 0.24]
};
let previewMode = null; // Only used for previews inside Scriptable.

function color(name) {
  const p = PALETTE[name];
  const light = new Color(p[0], p[2]);
  const dark = new Color(p[1], p[3]);
  if (previewMode === "light") return Color.dynamic(light, light);
  if (previewMode === "dark") return Color.dynamic(dark, dark);
  // iOS switches these automatically between light and dark appearances.
  return Color.dynamic(light, dark);
}
function gradient(a, b, c) {
  const g = new LinearGradient();
  g.colors = [color(a), color(b), color(c)];
  g.locations = [0, 0.55, 1];
  g.startPoint = new Point(0, 0);
  g.endPoint = new Point(1, 1);
  return g;
}

function nthSunday(year, month, n) {
  const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
  return 1 + (7 - first) % 7 + (n - 1) * 7;
}
function pacificOffset(ms) {
  const y = new Date(ms).getUTCFullYear();
  const start = Date.UTC(y, 2, nthSunday(y, 2, 2), 10);
  const end = Date.UTC(y, 10, nthSunday(y, 10, 1), 9);
  return ms >= start && ms < end ? -7 : -8;
}
function pacific(ms) {
  return new Date(ms + pacificOffset(ms) * 3600000);
}
function pacificDay(ms) {
  return pacific(ms).toISOString().slice(0, 10);
}
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function shortDate(day) {
  const d = new Date(day + "T12:00:00Z");
  return DAYS[d.getUTCDay()] + ", " + MONTHS[d.getUTCMonth()] + " " + d.getUTCDate();
}
function clock(ms) {
  const d = pacific(ms);
  const h = d.getUTCHours();
  const m = d.getUTCMinutes();
  return (h % 12 || 12) + ":" + String(m).padStart(2, "0") + (h < 12 ? " AM" : " PM");
}
function money(n) {
  const rounded = Math.round(Math.abs(n));
  const s = String(rounded).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return (n < 0 && rounded > 0 ? "−$" : "$") + s;
}
function nextRefresh(now) {
  let best = now + 1 * HOUR;
  const day = pacificDay(now);
  const base = new Date(day + "T00:00:00Z");
  const slots = [[0, 5], [4, 30], [7, 5], [22, 5]];
  for (let offset = 0; offset <= 1; offset++) {
    for (const [h, m] of slots) {
      const local = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate() + offset, h, m);
      let utc = local - pacificOffset(local) * HOUR;
      utc = local - pacificOffset(utc) * HOUR;
      if (utc > now + 60000 && utc < best) best = utc;
    }
  }
  return new Date(best);
}

const fm = FileManager.local();
const CACHE = fm.joinPath(fm.libraryDirectory(), "duo-hub-widget-cache-v1.json");
const CREDENTIALS_FILE = "duo-hub-widget-credentials.json";

function clearCache() {
  try { if (fm.fileExists(CACHE)) fm.remove(CACHE); } catch (_) {}
}

// Reads {clientId, clientSecret} from Scriptable's iCloud documents folder. Returns null if absent or invalid.
async function fileCredentials() {
  try {
    const icloud = FileManager.iCloud();
    const path = icloud.joinPath(icloud.documentsDirectory(), CREDENTIALS_FILE);
    if (!icloud.fileExists(path)) return null;
    try { await icloud.downloadFileFromiCloud(path); } catch (_) {}
    const c = JSON.parse(icloud.readString(path));
    const id = typeof c.clientId === "string" ? c.clientId.trim() : "";
    const secret = typeof c.clientSecret === "string" ? c.clientSecret.trim() : "";
    if (!id || !secret || /\s/.test(id) || /\s/.test(secret)) return null;
    return { id, secret, source: "file" };
  } catch (_) {
    return null;
  }
}

async function credentials() {
  const fromFile = await fileCredentials();
  if (fromFile) return fromFile;
  try {
    if (Keychain.contains(ID_KEY) && Keychain.contains(SECRET_KEY)) {
      const id = Keychain.get(ID_KEY);
      const secret = Keychain.get(SECRET_KEY);
      if (id && secret) return { id, secret, source: "keychain" };
    }
  } catch (_) {}
  return null;
}

async function hasCredentials() {
  return (await credentials()) !== null;
}
function finite(n) {
  return typeof n === "number" && isFinite(n);
}
function valid(d) {
  if (d && typeof d === "object" && d.generatedAt === undefined && typeof d.updatedAt === "string") {
    d.generatedAt = d.updatedAt;
  }
  if (!d || d.version !== 1 || typeof d.generatedAt !== "string" ||
      !isFinite(Date.parse(d.generatedAt)) ||
      typeof d.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(d.date) ||
      !Array.isArray(d.atAGlance) || !d.atAGlance.every(x => typeof x === "string")) return false;
  if (d.weather !== null) {
    if (!d.weather || typeof d.weather !== "object") return false;
    for (const k of ["summary", "high", "low"]) {
      if (d.weather[k] !== null && typeof d.weather[k] !== "string") return false;
    }
  }
  if (d.budget !== null) {
    const b = d.budget;
    if (!b || typeof b.month !== "string" || !/^\d{4}-\d{2}$/.test(b.month)) return false;
    if (![b.spent, b.target, b.cap].every(finite) || b.target <= 0 || b.cap <= 0) return false;
    if (b.projected !== null && !finite(b.projected)) return false;
  }
  return true;
}

async function loadData() {
  const creds = await credentials();
  if (!creds) {
    clearCache();
    return { data: null, message: "Open Scriptable and run Duo Hub to connect." };
  }
  let redirected = false;
  try {
    const r = new Request(WIDGET_URL);
    r.method = "GET";
    r.timeoutInterval = 15;
    r.allowInsecureRequest = false;
    r.headers = {
      "CF-Access-Client-Id": creds.id,
      "CF-Access-Client-Secret": creds.secret,
      "Accept": "application/json"
    };
    // Never forward credentials to another address.
    r.onRedirect = () => { redirected = true; return null; };
    const raw = await r.loadString();
    const status = r.response ? r.response.statusCode : 0;
    if (redirected || (status >= 300 && status < 400) || status === 401 || status === 403) {
      clearCache();
      return { data: null, message: "Access denied. Run Duo Hub in Scriptable to reconnect." };
    }
    if (status !== 200) throw new Error("unavailable");
    const d = JSON.parse(raw);
    if (!valid(d)) throw new Error("invalid response");
    try {
      fm.writeString(CACHE, JSON.stringify({ savedAt: Date.now(), data: d }));
    } catch (_) {}
    return { data: d, offline: false };
  } catch (_) {
    if (redirected) {
      clearCache();
      return { data: null, message: "Access denied. Run Duo Hub in Scriptable to reconnect." };
    }
    try {
      if (fm.fileExists(CACHE)) {
        const c = JSON.parse(fm.readString(CACHE));
        if (valid(c.data) && finite(c.savedAt) &&
            Date.now() - c.savedAt >= 0 && Date.now() - c.savedAt < 24 * HOUR) {
          return { data: c.data, offline: true };
        }
        clearCache();
      }
    } catch (_) { clearCache(); }
    return { data: null, message: "Duo Hub is unavailable. Tap to open the hub." };
  }
}

function stack(parent, horizontal) {
  const s = parent.addStack();
  if (horizontal) s.layoutHorizontally(); else s.layoutVertically();
  s.setPadding(0, 0, 0, 0);
  s.spacing = 0;
  if (horizontal) s.centerAlignContent();
  return s;
}
function text(parent, value, size, weight, tone, lines) {
  const t = parent.addText(String(value));
  t.font = weight === "bold" ? Font.boldSystemFont(size) :
    weight === "semibold" ? Font.semiboldSystemFont(size) :
    weight === "medium" ? Font.mediumSystemFont(size) : Font.systemFont(size);
  t.textColor = color(tone || "text");
  t.lineLimit = lines || 1;
  t.minimumScaleFactor = 0.9;
  return t;
}
function card(w) {
  const c = stack(w, false);
  c.backgroundColor = color("card");
  c.cornerRadius = 16;
  c.borderColor = color("edge");
  c.borderWidth = 1;
  c.setPadding(7, 10, 7, 10);
  return c;
}
function row(parent) {
  return stack(parent, true);
}
function divider(parent) {
  const d = stack(parent, true);
  d.backgroundColor = color("sep");
  d.addSpacer();
  d.size = new Size(0, 1);
}
function weatherSymbol(summary) {
  const s = (summary || "").toLowerCase();
  if (/thunder|storm/.test(s)) return "cloud.bolt.rain.fill";
  if (/snow/.test(s)) return "cloud.snow.fill";
  if (/rain|shower|drizzle/.test(s)) return "cloud.rain.fill";
  if (/partly|partial/.test(s)) return "cloud.sun.fill";
  if (/cloud|overcast/.test(s)) return "cloud.fill";
  if (/fog|mist|haze/.test(s)) return "cloud.fog.fill";
  if (/sun|clear/.test(s)) return "sun.max.fill";
  return "thermometer.medium";
}
function segment(bar, width, tone) {
  if (width < 0.5) return;
  const s = stack(bar, true);
  s.size = new Size(width, 8);
  s.backgroundColor = color(tone);
}
function budgetBar(parent, b, tone) {
  const bar = row(parent);
  bar.cornerRadius = 4;
  bar.backgroundColor = color("track");
  // Reference large widget: 334 x 354 pt. Width = 334 - 24 outer padding - 20 inner padding.
  const width = 290;
  const scale = Math.max(b.cap, b.target, b.spent, 1);
  const fill = Math.max(0, Math.min(1, b.spent / scale)) * width;
  const target = Math.max(2, Math.min(width - 2, b.target / scale * width));
  const cuts = [0, target - 1, target + 1, width];
  for (let i = 0; i < cuts.length - 1; i++) {
    const a = cuts[i], z = cuts[i + 1];
    if (i === 1) {
      segment(bar, z - a, "text");
      continue;
    }
    const mid = Math.max(a, Math.min(z, fill));
    segment(bar, mid - a, tone);
    segment(bar, z - mid, "track");
  }
}

function render(result, privateMode) {
  const w = new ListWidget();
  w.url = OPEN_URL;
  w.backgroundGradient = gradient("bg1", "bg2", "bg3");
  w.setPadding(11, 12, 9, 12);
  w.spacing = 0;
  const now = Date.now();
  w.refreshAfterDate = nextRefresh(now);

  const header = row(w);
  header.setPadding(0, 3, 0, 3);
  text(header, "Duo Hub", 18, "bold", "text");
  header.addSpacer();
  text(header, shortDate(pacificDay(now)), 12, "medium", "sub");
  w.addSpacer(6);

  if (!result.data) {
    const c = card(w);
    text(c, "Today", 15, "semibold");
    c.addSpacer(6);
    const t = text(c, result.message || "Open Duo Hub to view today.", 14, "regular", "sub", 4);
    t.minimumScaleFactor = 0.9;
    const full = row(c);
    full.addSpacer();
    w.addSpacer();
    return w;
  }

  const d = result.data;
  const oldDay = d.previousDay || d.date !== pacificDay(now);

  const weather = card(w);
  const wr = row(weather);
  const symbol = SFSymbol.named(weatherSymbol(oldDay || !d.weather ? "" : d.weather.summary));
  symbol.applyFont(Font.systemFont(22));
  const wi = wr.addImage(symbol.image);
  wi.imageSize = new Size(26, 26);
  wi.tintColor = color("blue");
  wr.addSpacer(9);
  const wl = stack(wr, false);
  text(wl, "Weather", 14, "semibold");
  wl.addSpacer(2);
  text(wl, oldDay ? "Waiting for today's forecast." :
    d.weather ? (d.weather.summary || "Forecast available in Duo Hub.") : "Weather unavailable.",
    12, "regular", "sub");
  wr.addSpacer();
  if (!oldDay && d.weather) {
    const temps = stack(wr, false);
    text(temps, "High: " + (d.weather.high || "—"), 13, "semibold");
    temps.addSpacer(2);
    text(temps, "Low: " + (d.weather.low || "—"), 13, "medium", "sub");
  }

  w.addSpacer(6);
  w.addSpacer();
  const budget = card(w);
  const br = row(budget);
  text(br, "Budget", 14, "semibold");
  br.addSpacer();

  if (privateMode) {
    text(br, "Hidden", 12, "medium", "sub");
    budget.addSpacer(5);
    text(budget, "Tap to view your budget in Duo Hub.", 12, "regular", "sub", 2);
  } else if (!d.budget) {
    text(br, "Unavailable", 12, "medium", "sub");
  } else {
    const b = d.budget;
    let tone = "green", pace = "On Track";
    if (b.spent > b.cap || b.pace === "over") { tone = "red"; pace = "! Over Pace"; }
    else if (b.spent > b.target || (b.projected !== null && b.projected > b.target) || b.pace === "watch") {
      tone = "orange"; pace = "! Watch Spending";
    }
    if (b.month !== pacificDay(now).slice(0, 7)) {
      tone = "orange";
      pace = "Previous Month: " + MONTHS[Number(b.month.slice(5, 7)) - 1];
    }
    text(br, pace, 12, "semibold", tone);
    if (b.projected !== null && b.month === pacificDay(now).slice(0, 7)) {
      text(br, "  ·  Projected: " + money(b.projected), 11.5, "medium",
        b.projected > b.target ? "orange" : "sub");
    }
    budget.addSpacer(5);

    const amounts = row(budget);
    const cells = [["Spent", b.spent], ["Target", b.target], ["Cap", b.cap]];
    cells.forEach((entry, i) => {
      const col = stack(amounts, false);
      text(col, entry[0], 11, "medium", "sub");
      col.addSpacer(1);
      text(col, money(entry[1]), i === 0 ? 18 : 16, i === 0 ? "bold" : "semibold");
      if (i < cells.length - 1) amounts.addSpacer();
    });
    budget.addSpacer(6);
    budgetBar(budget, b, tone);
    budget.addSpacer(6);

    const balances = row(budget);
    // Use exact differences for the sign; round only for display.
    const targetDiff = b.target - b.spent;
    const capDiff = b.cap - b.spent;
    text(balances, (targetDiff < 0 ? "Over Target: " : "Left to Target: ") +
      money(Math.abs(targetDiff)), 11.5, "semibold", targetDiff < 0 ? "orange" : "text");
    balances.addSpacer();
    text(balances, (capDiff < 0 ? "Over Cap: " : "Left to Cap: ") +
      money(Math.abs(capDiff)), 11.5, "semibold", capDiff < 0 ? "red" : "text");

  }

  w.addSpacer(6);
  w.addSpacer();
  const glance = card(w);
  text(glance, "At A Glance", 14, "semibold");
  glance.addSpacer(5);
  let bullets = oldDay ? ["Waiting for today's update."] :
    d.atAGlance.slice(0, 6);
  if (privateMode) bullets = ["Tap to view today's summary."];
  if (bullets.length === 0) bullets = ["No summary available for today."];

  const shown = [];
  let lineBudget = 0;
  for (const b of bullets) {
    const estimate = Math.max(1, Math.ceil(b.length / 43));
    if (shown.length >= 4) break;
    if (shown.length > 0 && lineBudget + estimate > 4) break;
    shown.push(b);
    lineBudget += estimate;
  }
  shown.forEach((b, i) => {
    if (i > 0) {
      glance.addSpacer(3);
      divider(glance);
      glance.addSpacer(3);
    }
    const line = row(glance);
    line.topAlignContent();
    text(line, "•", 12.5, "bold", "blue");
    line.addSpacer(6);
    text(line, b, 12.5, "regular", "text", 2);
    line.addSpacer();
  });
  const expand = row(glance);
  expand.addSpacer();

  w.addSpacer();
  const footer = row(w);
  footer.setPadding(5, 3, 0, 3);
  const updated = Date.parse(d.generatedAt);
  const day = pacificDay(updated);
  const stamp = (day === pacificDay(now) ? "" : shortDate(day) + ", ") + clock(updated) + " PT";
  const stale = result.offline || oldDay || now - updated > 12 * HOUR;
  text(footer, (result.offline ? "Offline · " : stale ? "Outdated · " : "") +
    "Updated: " + stamp, 10.5, "medium", stale ? "orange" : "sub");
  footer.addSpacer();
  if (!privateMode && !oldDay && d.atAGlance.length > shown.length) {
    text(footer, "More in Hub", 10.5, "medium", "blue");
  }
  return w;
}

async function connect() {
  const a = new Alert();
  a.title = "Connect Duo Hub";
  a.message = "Credentials normally come from duo-hub-widget-credentials.json in the Scriptable folder of iCloud Drive. You can also enter them here to save them in Scriptable's Keychain as a fallback.";
  a.addTextField("Client ID", "");
  a.addSecureTextField("Client Secret", "");
  a.addAction("Save Credentials");
  a.addCancelAction("Cancel");
  if (await a.presentAlert() === -1) return false;
  const id = a.textFieldValue(0).trim();
  const secret = a.textFieldValue(1).trim();
  if (!id || !secret || /\s/.test(id) || /\s/.test(secret)) {
    const err = new Alert();
    err.title = "Credentials Not Saved";
    err.message = "Enter both values without spaces or line breaks.";
    err.addAction("OK");
    await err.presentAlert();
    return false;
  }
  clearCache();
  Keychain.set(ID_KEY, id);
  Keychain.set(SECRET_KEY, secret);
  return true;
}

async function disconnect() {
  const a = new Alert();
  a.title = "Disconnect Duo Hub?";
  a.message = "This removes Keychain credentials and cached widget data from this iPhone. If duo-hub-widget-credentials.json is still in the Scriptable iCloud folder, the widget keeps using it; delete that file too. To disable the token everywhere, also delete it in Cloudflare.";
  a.addAction("Disconnect");
  a.addCancelAction("Cancel");
  if (await a.presentAlert() === -1) return;
  if (Keychain.contains(ID_KEY)) Keychain.remove(ID_KEY);
  if (Keychain.contains(SECRET_KEY)) Keychain.remove(SECRET_KEY);
  clearCache();
}

async function main() {
  if (config.runsInWidget) {
    const family = config.widgetFamily || "large";
    if (family.indexOf("accessory") === 0) {
      const w = new ListWidget();
      w.url = OPEN_URL;
      w.addText("Duo Hub");
      Script.setWidget(w);
      return;
    }
    const privateMode = String(args.widgetParameter || "").trim().toLowerCase() === "private";
    Script.setWidget(render(await loadData(), privateMode));
    return;
  }

  // Shortcuts and other non-UI runs should not display a credential prompt.
  if (config.runsWithSiri) return;

  if (!(await hasCredentials())) {
    if (!(await connect())) return;
    await render(await loadData(), false).presentLarge();
    return;
  }
  const menu = new Alert();
  menu.title = "Duo Hub Widget";
  menu.addAction("Preview Light");
  menu.addAction("Preview Dark");
  menu.addAction("Replace Credentials");
  menu.addAction("Disconnect");
  menu.addCancelAction("Cancel");
  const choice = await menu.presentAlert();
  if (choice === 0 || choice === 1) {
    previewMode = choice === 0 ? "light" : "dark";
    await render(await loadData(), false).presentLarge();
  } else if (choice === 2) {
    if (await connect()) await render(await loadData(), false).presentLarge();
  } else if (choice === 3) {
    await disconnect();
  }
}

await main();
Script.complete();
