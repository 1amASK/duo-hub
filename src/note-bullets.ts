/** Work Notes bullet lists stored as markdown-style text: "- " lines, two spaces per nesting level. */

export interface NoteLine {
  bullet: boolean;
  /** 0-based nesting level; only meaningful for bullets. */
  level: number;
  text: string;
}

export const MAX_BULLET_LEVEL = 2; // three levels: 0, 1, 2
export const BULLET_GLYPHS = ["•", "◦", "▪"];

const BULLET_RE = /^( *)(?:[-*•◦▪])(?: +(.*))?$/;

export function parseNote(body: string): NoteLine[] {
  if (body === "") return [];
  return body.replace(/\r\n?/g, "\n").split("\n").map((raw) => {
    const m = BULLET_RE.exec(raw.replace(/\t/g, "  "));
    if (m) {
      const level = Math.min(MAX_BULLET_LEVEL, Math.floor(m[1].length / 2));
      return { bullet: true, level, text: m[2] ?? "" };
    }
    return { bullet: false, level: 0, text: raw };
  });
}

export function serializeNote(lines: NoteLine[]): string {
  return lines
    .map((l) => (l.bullet ? "  ".repeat(Math.max(0, Math.min(MAX_BULLET_LEVEL, l.level))) + "- " + l.text : l.text))
    .join("\n");
}

export function hasBullets(body: string): boolean {
  return parseNote(body).some((l) => l.bullet);
}

/** Lines shown for a note. A new or empty note starts with one empty bullet. */
export function editorLines(body: string): NoteLine[] {
  const lines = parseNote(body);
  return lines.length === 0 ? [{ bullet: true, level: 0, text: "" }] : lines;
}

export interface EditResult {
  lines: NoteLine[];
  index: number;
  /** Caret offset within the resulting line. */
  offset: number;
}

/** Return key. offset is the caret position in the line's text. */
export function enterLine(lines: NoteLine[], index: number, offset: number): EditResult {
  const next = lines.map((l) => ({ ...l }));
  const line = next[index];
  if (!line) {
    next.push({ bullet: true, level: 0, text: "" });
    return { lines: next, index: next.length - 1, offset: 0 };
  }
  if (line.bullet && line.text.trim() === "") {
    if (line.level > 0) {
      line.level -= 1;
      return { lines: next, index, offset: 0 };
    }
    line.bullet = false;
    line.text = "";
    return { lines: next, index, offset: 0 };
  }
  const before = line.text.slice(0, offset);
  const after = line.text.slice(offset);
  line.text = before;
  next.splice(index + 1, 0, { bullet: line.bullet, level: line.level, text: after });
  return { lines: next, index: index + 1, offset: 0 };
}

export function indentLine(lines: NoteLine[], index: number, offset: number): EditResult {
  const next = lines.map((l) => ({ ...l }));
  const line = next[index];
  if (!line) return { lines: next, index, offset };
  if (!line.bullet) {
    line.bullet = true;
    line.level = 0;
    return { lines: next, index, offset };
  }
  if (line.level < MAX_BULLET_LEVEL) line.level += 1;
  return { lines: next, index, offset };
}

export function outdentLine(lines: NoteLine[], index: number, offset: number): EditResult {
  const next = lines.map((l) => ({ ...l }));
  const line = next[index];
  if (!line || !line.bullet) return { lines: next, index, offset };
  if (line.level > 0) line.level -= 1;
  else line.bullet = false;
  return { lines: next, index, offset };
}

/** Toggle the bullet on one line (plain text stays possible). */
export function toggleBulletLine(lines: NoteLine[], index: number, offset: number): EditResult {
  const next = lines.map((l) => ({ ...l }));
  const line = next[index];
  if (!line) return { lines: next, index, offset };
  if (line.bullet) {
    line.bullet = false;
    line.level = 0;
  } else {
    line.bullet = true;
    line.level = 0;
    line.text = line.text.replace(/^\s+/, "");
  }
  return { lines: next, index, offset };
}

/** Backspace at the start of a bullet: outdent, then turn the bullet off. Returns null if not handled. */
export function backspaceAtStart(lines: NoteLine[], index: number, offset: number): EditResult | null {
  const line = lines[index];
  if (!line || offset !== 0 || !line.bullet) return null;
  return outdentLine(lines, index, offset);
}

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

/** Read-only rendering of a stored note with nested bullets. */
export function noteBodyHtml(body: string): string {
  const lines = parseNote(body);
  if (lines.length === 0) return "";
  let html = "";
  const open: number[] = [];
  let inPlain = false;
  const closeLists = (toLevel: number) => {
    while (open.length > toLevel) {
      html += "</li></ul>";
      open.pop();
    }
  };
  for (const l of lines) {
    if (!l.bullet) {
      closeLists(0);
      html += '<div class="note-plain">' + (l.text ? esc(l.text) : "<br>") + "</div>";
      inPlain = true;
      continue;
    }
    inPlain = false;
    if (open.length === 0 || l.level > open[open.length - 1]) {
      // open lists until this level
      while (open.length === 0 || open[open.length - 1] < l.level) {
        const lvl = open.length === 0 ? 0 : open[open.length - 1] + 1;
        html += '<ul class="note-list lvl-' + Math.min(lvl, MAX_BULLET_LEVEL) + '"><li>';
        open.push(lvl);
        if (lvl === l.level) break;
      }
    } else {
      while (open.length > 1 && open[open.length - 1] > l.level) {
        html += "</li></ul>";
        open.pop();
      }
      html += "</li><li>";
    }
    html += esc(l.text);
  }
  void inPlain;
  while (open.length > 0) {
    html += "</li></ul>";
    open.pop();
  }
  return '<div class="note-rendered">' + html + "</div>";
}
