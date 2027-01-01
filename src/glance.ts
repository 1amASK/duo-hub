import type { GlanceItem, Snapshot } from "./types";
import { escapeHtml } from "./format";

function clock(h: number, m: number): { text: string; period: string } {
  const period = h >= 12 ? "PM" : "AM";
  const hour = h % 12 || 12;
  return { text: m === 0 ? String(hour) : hour + ":" + String(m).padStart(2, "0"), period };
}

function friendlyTimes(text: string): string {
  let s = text.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\s*[–—-]\s*([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*[AP]M\b)/g,
    (_m, h1: string, m1: string, h2: string, m2: string) => {
      const a = clock(Number(h1), Number(m1));
      const b = clock(Number(h2), Number(m2));
      return "from " + a.text + (a.period === b.period ? "" : " " + a.period) + " to " + b.text + " " + b.period;
    });
  s = s.replace(/\b([01]?\d|2[0-3]):([0-5]\d)\b(?!\s*[AP]M\b)/g, (_m, h: string, m: string) => {
    const a = clock(Number(h), Number(m));
    return a.text + " " + a.period;
  });
  s = s.replace(/\bfrom (\d{1,2}(?::\d{2})?) (AM|PM) to (\d{1,2}(?::\d{2})?) \2\b/g, "from $1 to $3 $2");
  return s.replace(/\b(is|are|starts|at)\s+from\b/g, "from");
}

function splitOutsideQuotes(text: string): string[] {
  // Protect quoted punctuation so names remain intact.
  const quotes: string[] = [];
  const protectedText = text.replace(/“[^”]*”|"[^"]*"/g, (q) => {
    quotes.push(q);
    const boundary = /[.!?][”"]$/.test(q) ? "\n" : "";
    return "\uE000" + (quotes.length - 1) + "\uE001" + boundary;
  });
  const parts = protectedText
    .split(/\n+|(?<=[.!?])\s+(?=[A-Z0-9$\uE000•-])|;\s+|,\s+(?:and|but|while)\s+|\s+•\s+/);
  return parts.map((p) => p.replace(/\uE000(\d+)\uE001/g, (_m, i: string) => quotes[Number(i)] ?? "").trim()).filter(Boolean);
}

function shorten(input: string): string {
  let s = friendlyTimes(input.replace(/^[\s•*▪◦-]+|^\s*\d+[.)]\s+/g, "").trim());
  if (!s) return "";
  s = s.replace(/\s*\([^)]*\)/g, "").trim();

  // Keep the main scheduled activity and drop extra qualifying clauses.
  const timed = /^(.{1,110}?\bfrom \d{1,2}(?::\d{2})?(?: [AP]M)? to \d{1,2}(?::\d{2})? [AP]M)\s+(?:for|with|to|because|so)\b.*$/i.exec(s);
  if (timed) s = timed[1];

  s = s.replace(/^tomorrow is an all-day\s+/i, "Tomorrow has an all-day event: ");


  const words = s.split(/\s+/);
  if (words.length > 13) {
    // Split at a natural clause boundary rather than cutting in the middle of a phrase.
    const boundaries = [...s.matchAll(/,\s+|\s+(?:because|while|which|that includes|for the|with the|before|after)\s+/gi)]
      .map((m) => m.index ?? 0)
      .filter((i) => s.slice(0, i).split(/\s+/).length >= 4 && s.slice(0, i).split(/\s+/).length <= 13);
    if (boundaries.length > 0) s = s.slice(0, boundaries[boundaries.length - 1]);
  }
  s = s.replace(/[\s,;:]+$/g, "");
  s = s.charAt(0).toUpperCase() + s.slice(1);
  if (!/[.!?]["”’]?$/.test(s)) s += ".";
  return s;
}

function splitLong(part: string): string[] {
  // Separate two coordinated sentences that each have their own subject and verb.
  const pieces = part.split(/\s+and\s+(?=(?:the|a|an|your|you|today|tomorrow|there|we)\s+(?:\S+\s+){0,3}(?:is|are|was|were|has|have|will|need|needs|starts|ends|begins)\b)/i);
  return pieces.length > 1 ? pieces : [part];
}

export function glanceBullets(snapshot: Snapshot): string[] {
  const items = snapshot.today.glanceItems;
  if (items && items.length > 0) {
    if (snapshot.today.calendar && items.length > 6) {
      const calendar = items.filter((item) => item.kind === "calendar");
      const other = items.filter((item) => item.kind !== "calendar");
      const chosenCalendar = calendar.slice(0, 3);
      const chosen = new Set([...chosenCalendar, ...other.slice(0, Math.max(0, 6 - chosenCalendar.length))]);
      for (const item of calendar.slice(3)) if (chosen.size < 6) chosen.add(item);
      return items.filter((item) => chosen.has(item)).map((item) => item.short).filter(Boolean);
    }
    return items.map((item) => item.short).filter(Boolean).slice(0, 6);
  }
  const source = snapshot.today.glance?.trim() ?? "";
  if (!source) return [];
  const dayType = (snapshot.today.dayType ?? "").toLowerCase();
  let parts = splitOutsideQuotes(source.replace(/^[ \t]*(?:[•▪◦*-]|\d+[.)])[ \t]+/gm, ""))
    .flatMap(splitLong)
    .map(shorten)
    .filter(Boolean);

  const meaningful = parts.filter((p) => {
    const bare = p.replace(/[.!?]+$/, "").toLowerCase();
    return bare !== dayType && bare !== "day off" && bare !== "work day" && bare !== "sample day" && bare !== "today";
  });
  if (meaningful.length >= 3) parts = meaningful;

  const out: string[] = [];
  const add = (p: string) => {
    if (p && !out.some((x) => x.toLowerCase() === p.toLowerCase())) out.push(p);
  };
  parts.forEach(add);

  if (out.length < 3) {
    const w = snapshot.today.workout;
    const day = snapshot.schedule.days.find((d) => d.date === snapshot.today.date);
    const workout = day?.blocks.find((b) => b.kind === "workout");
    if (workout) add(shorten("Workout at " + workout.start));
    else if (w?.name) add(shorten("Workout: " + w.name.split(" · ")[0]));
    const weather = snapshot.today.weather;
    if (out.length < 3 && weather?.high && weather.low) add("High " + weather.high + ", low " + weather.low + ".");
    if (out.length < 3 && snapshot.money) {
      const left = snapshot.money.cap - snapshot.money.spent;
      if (Number.isFinite(left)) {
        const amount = "$" + Math.round(Math.abs(left)).toLocaleString("en-US");
        add(left >= 0 ? amount + " left in the budget." : amount + " over the budget cap.");
      }
    }
  }
  return out.slice(0, 6);
}

export function glanceListHtml(snapshot: Snapshot): string {
  return '<ul class="glance-list">' + glanceBullets(snapshot)
    .map((b) => '<li class="insight plain"><div class="body">' + escapeHtml(b) + "</div></li>")
    .join("") + "</ul>";
}

function friendlyDue(value: string | undefined): string {
  if (!value) return "";
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!m) return value;
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return months[Number(m[2]) - 1] + " " + String(Number(m[3]));
}

function money(n: number | undefined): string {
  if (typeof n !== "number" || !Number.isFinite(n)) return "";
  return n.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

function stepLine(step: { text: string; minutes?: number; done?: boolean }): string {
  const mins = typeof step.minutes === "number" ? " · " + step.minutes + " min" : "";
  const done = step.done ? " · Done" : "";
  return escapeHtml(step.text + mins + done);
}

function fact(label: string, value: string | undefined): string {
  if (!value) return "";
  return '<div class="glance-fact"><span class="glance-fact-k">' + escapeHtml(label) + '</span><span class="glance-fact-v">' + escapeHtml(value) + "</span></div>";
}

function detailBody(item: GlanceItem): string {
  const d = item.detail ?? {};
  const parts: string[] = [];
  if (item.kind === "workout") {
    parts.push(fact("Workout", d.title));
    parts.push(fact("Time", d.timeWindow));
    if (d.segments && d.segments.length) {
      parts.push('<div class="glance-sub">Segments</div><ol class="glance-steps">' + d.segments.map((seg) => '<li>' + escapeHtml(seg.name) + (seg.duration ? ' <span class="glance-dur">' + escapeHtml(seg.duration) + "</span>" : "") + "</li>").join("") + "</ol>");
    }
    parts.push(fact("Equipment", d.equipment));
  } else if (item.kind === "study") {
    parts.push(fact("Course", d.course));
    parts.push(fact("Module", d.module));
    parts.push(fact("Today's Goal", d.goal));
    if (d.steps && d.steps.length) {
      parts.push('<div class="glance-sub">Steps</div><ol class="glance-steps">' + d.steps.map((st) => "<li>" + stepLine(st) + "</li>").join("") + "</ol>");
    }
    if (d.ifAble && d.ifAble.length) {
      parts.push('<div class="glance-sub">If Able</div><ul class="glance-steps">' + d.ifAble.map((st) => "<li>" + stepLine(st) + "</li>").join("") + "</ul>");
    }
    if (d.notes) parts.push('<div class="body glance-note">' + escapeHtml(d.notes) + "</div>");
  } else if (item.kind === "calendar") {
    for (const ev of d.events ?? []) {
      parts.push(fact(ev.when || "Event", ev.title));
      if (ev.notes) parts.push('<div class="body glance-note">' + escapeHtml(ev.notes) + "</div>");
    }
    if (!(d.events && d.events.length) && d.notes) parts.push('<div class="body">' + escapeHtml(d.notes) + "</div>");
  } else if (item.kind === "bill") {
    parts.push(fact("Payee", d.payee));
    parts.push(fact("Amount", money(d.amount)));
    parts.push(fact("Due", friendlyDue(d.due)));
    parts.push(fact("Account", d.accountName));
    parts.push(fact("Status", d.status));
  } else if (item.kind === "reminder") {
    for (const rem of d.reminders ?? []) {
      const bits = [rem.list, rem.time].filter(Boolean).join(" · ");
      parts.push(fact(bits || "Reminder", rem.title));
    }
  } else if (item.kind === "budget") {
    parts.push(fact("Spent", money(d.spent)));
    parts.push(fact("Target", money(d.target)));
    parts.push(fact("Cap", money(d.cap)));
    if (d.overLimit && d.overLimit.length) {
      parts.push('<div class="glance-sub">Over Their Limits</div><ul class="glance-steps">' + d.overLimit.map((c) => "<li>" + escapeHtml(c.name + " · " + money(c.spent) + " of " + money(c.budget)) + "</li>").join("") + "</ul>");
    }
  } else if (d.notes) {
    parts.push('<div class="body">' + escapeHtml(d.notes) + "</div>");
  }
  const link = item.link
    ? '<button type="button" class="glance-link" data-action="tab" data-tab="' + escapeHtml(item.link.tab) + '">' + escapeHtml(item.link.label) + " ›</button>"
    : "";
  return parts.filter(Boolean).join("") + link;
}

export function glanceDetailHtml(snapshot: Snapshot): string {
  const items = snapshot.today.glanceItems;
  if (!items || items.length === 0) return glanceListHtml(snapshot);
  return '<div class="glance-detail">' + items.map((item) =>
    '<section class="insight plain glance-section" data-glance-id="' + escapeHtml(item.id) + '" data-glance-kind="' + escapeHtml(item.kind) + '">' +
    '<div class="grow"><div class="glance-short">' + escapeHtml(item.short) + "</div>" + detailBody(item) + "</div></section>"
  ).join("") + "</div>";
}
