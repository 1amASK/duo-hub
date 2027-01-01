import {
  backspaceAtStart,
  editorLines,
  enterLine,
  indentLine,
  outdentLine,
  parseNote,
  serializeNote,
  toggleBulletLine,
  type NoteLine,
} from "./note-bullets";
import { escapeHtml } from "./format";
import { bindNoteKeyboardToolbar } from "./note-keyboard-toolbar";

const EDITOR_ID = "work-note-textarea";

export function noteToolbarHtml(): string {
  return '<div class="note-toolbar" role="toolbar" aria-label="Note List Tools">' +
    '<button type="button" class="note-tool" data-action="note-outdent" aria-label="Outdent" title="Outdent">⇤ Outdent</button>' +
    '<button type="button" class="note-tool" data-action="note-indent" aria-label="Indent" title="Indent">Indent ⇥</button>' +
    '<button type="button" class="note-tool" data-action="note-toggle-bullet" aria-label="Bullet" title="Bullet" aria-pressed="true">• Bullet</button>' +
    "</div>";
}

export function noteEditorHtml(body: string, day: string, rows: number): string {
  const lines = editorLines(body);
  return '<div id="' + EDITOR_ID + '" class="rem-textarea note-editor" contenteditable="true" role="textbox" aria-multiline="true" ' +
    'aria-label="Work Notes" data-action="note-input" data-day="' + escapeHtml(day) + '" data-placeholder="What happened today?" ' +
    'style="min-height:' + rows * 24 + 'px" spellcheck="true">' + linesHtml(lines) + "</div>";
}

function linesHtml(lines: NoteLine[]): string {
  return lines.map((l) => {
    const text = l.text ? escapeHtml(l.text) : "<br>";
    if (l.bullet) return '<div class="note-line bullet" data-level="' + l.level + '">' + text + "</div>";
    return '<div class="note-line plain">' + text + "</div>";
  }).join("");
}

export function getNoteEditor(): HTMLElement | null {
  return document.getElementById(EDITOR_ID);
}

function lineElements(editor: HTMLElement): HTMLElement[] {
  const els = [...editor.children].filter((c): c is HTMLElement => c instanceof HTMLElement && c.classList.contains("note-line"));
  return els;
}

/** Normalize browser edits (bare text nodes, <div>, <br>) into note-line divs. */
function normalize(editor: HTMLElement): void {
  for (const node of [...editor.childNodes]) {
    if (node instanceof HTMLElement && node.classList.contains("note-line")) continue;
    if (node.nodeType === Node.TEXT_NODE && !(node.textContent ?? "").length) {
      node.remove();
      continue;
    }
    const div = document.createElement("div");
    div.className = "note-line plain";
    editor.insertBefore(div, node);
    div.appendChild(node);
  }
  if (editor.children.length === 0) {
    editor.innerHTML = linesHtml(editorLines(""));
  }
}

export function readEditorLines(editor: HTMLElement): NoteLine[] {
  normalize(editor);
  return lineElements(editor).map((el) => {
    const bullet = el.classList.contains("bullet");
    const level = bullet ? Math.max(0, Math.min(2, Number(el.dataset.level ?? 0) || 0)) : 0;
    let text = el.textContent ?? "";
    if (el.childNodes.length === 1 && el.firstChild instanceof HTMLBRElement) text = "";
    return { bullet, level, text: text.replace(/\n/g, " ") };
  });
}

export function readEditorBody(editor: HTMLElement): string {
  const lines = readEditorLines(editor);
  // An untouched new note is just the starter bullet; store it as empty.
  if (lines.length === 1 && lines[0].bullet && lines[0].text === "") return "";
  return serializeNote(lines);
}

function caretLine(editor: HTMLElement): { index: number; offset: number } {
  const sel = window.getSelection();
  const els = lineElements(editor);
  if (!sel || sel.rangeCount === 0) return { index: Math.max(0, els.length - 1), offset: els.length ? (els[els.length - 1].textContent ?? "").length : 0 };
  let node: Node | null = sel.getRangeAt(0).startContainer;
  let line: HTMLElement | null = null;
  while (node && node !== editor) {
    if (node instanceof HTMLElement && node.classList.contains("note-line")) { line = node; break; }
    node = node.parentNode;
  }
  if (!line) return { index: Math.max(0, els.length - 1), offset: 0 };
  const index = els.indexOf(line);
  const range = sel.getRangeAt(0).cloneRange();
  const pre = document.createRange();
  pre.selectNodeContents(line);
  try {
    pre.setEnd(range.startContainer, range.startOffset);
  } catch {
    return { index, offset: 0 };
  }
  return { index, offset: pre.toString().length };
}

function placeCaret(editor: HTMLElement, index: number, offset: number): void {
  const els = lineElements(editor);
  const el = els[Math.max(0, Math.min(index, els.length - 1))];
  if (!el) return;
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  let remaining = offset;
  let placed = false;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  let n = walker.nextNode();
  while (n) {
    const len = (n.textContent ?? "").length;
    if (remaining <= len) {
      range.setStart(n, remaining);
      placed = true;
      break;
    }
    remaining -= len;
    n = walker.nextNode();
  }
  if (!placed) {
    range.selectNodeContents(el);
    range.collapse(false);
  }
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

function writeLines(editor: HTMLElement, lines: NoteLine[], index: number, offset: number): void {
  editor.innerHTML = linesHtml(lines.length ? lines : editorLines(""));
  editor.focus({ preventScroll: true });
  placeCaret(editor, index, offset);
  editor.dispatchEvent(new Event("input", { bubbles: true }));
}

type Op = "enter" | "indent" | "outdent" | "toggle" | "backspace";

export function applyNoteOp(op: Op): boolean {
  const editor = getNoteEditor();
  if (!editor) return false;
  normalize(editor);
  const lines = readEditorLines(editor);
  const { index, offset } = caretLine(editor);
  let result;
  if (op === "enter") result = enterLine(lines, index, offset);
  else if (op === "indent") result = indentLine(lines, index, offset);
  else if (op === "outdent") result = outdentLine(lines, index, offset);
  else if (op === "toggle") result = toggleBulletLine(lines, index, offset);
  else {
    const r = backspaceAtStart(lines, index, offset);
    if (!r) return false;
    result = r;
  }
  writeLines(editor, result.lines, result.index, result.offset);
  updateBulletButton();
  return true;
}

export function updateBulletButton(): void {
  const editor = getNoteEditor();
  const btn = document.querySelector<HTMLElement>('[data-action="note-toggle-bullet"]');
  if (!editor || !btn) return;
  const lines = readEditorLines(editor);
  const { index } = caretLine(editor);
  const on = Boolean(lines[index]?.bullet);
  btn.setAttribute("aria-pressed", on ? "true" : "false");
  btn.classList.toggle("on", on);
}

let bound = false;
export function bindNoteEditor(root: HTMLElement): void {
  if (bound) return;
  bound = true;
  bindNoteKeyboardToolbar(root);
  // Keep the caret and the on-screen keyboard in the editor when tapping toolbar buttons.
  for (const type of ["pointerdown", "mousedown"] as const) {
    document.addEventListener(type, (event) => {
      if (!(event.target instanceof Element) || (!root.contains(event.target) && !event.target.closest(".note-toolbar-floating"))) return;
      if (!(event.target instanceof Element)) return;
      const t = event.target.closest<HTMLElement>("[data-action^='note-']");
      const floatingToolbar = event.target.closest(".note-toolbar-floating");
      if (floatingToolbar || (t && ["note-indent", "note-outdent", "note-toggle-bullet"].includes(t.dataset.action ?? ""))) {
        event.preventDefault();
      }
    });
  }
  root.addEventListener("keydown", (event) => {
    const editor = getNoteEditor();
    if (!editor || !(event.target instanceof Node) || !editor.contains(event.target)) return;
    if (event.isComposing) return;
    if (event.key === "Enter" && !event.shiftKey) {
      const lines = readEditorLines(editor);
      const { index } = caretLine(editor);
      if (lines[index]?.bullet) {
        event.preventDefault();
        applyNoteOp("enter");
      } else if (lines.length === 1 && lines[0].text === "") {
        event.preventDefault();
      }
      return;
    }
    if (event.key === "Tab") {
      event.preventDefault();
      applyNoteOp(event.shiftKey ? "outdent" : "indent");
      return;
    }
    if (event.key === "Backspace") {
      if (applyNoteOp("backspace")) event.preventDefault();
    }
  }, true);
  root.addEventListener("keyup", (event) => {
    const editor = getNoteEditor();
    if (editor && event.target instanceof Node && editor.contains(event.target)) updateBulletButton();
  });
  // The floating toolbar lives outside #app, so root delegation does not receive its clicks.
  document.addEventListener("click", (event) => {
    if (!(event.target instanceof Element)) return;
    const toolbar = event.target.closest(".note-toolbar-overlay .note-toolbar-floating");
    if (!toolbar || root.contains(toolbar)) return;
    const action = event.target.closest<HTMLElement>("[data-action]")?.dataset.action;
    if (action === "note-indent" || action === "note-outdent" || action === "note-toggle-bullet") {
      applyNoteOp(action === "note-indent" ? "indent" : action === "note-outdent" ? "outdent" : "toggle");
    }
  });
  root.addEventListener("click", (event) => {
    const editor = getNoteEditor();
    if (editor && event.target instanceof Node && editor.contains(event.target)) updateBulletButton();
  });
  // Paste as plain text lines.
  root.addEventListener("paste", (event) => {
    const editor = getNoteEditor();
    if (!editor || !(event.target instanceof Node) || !editor.contains(event.target)) return;
    const text = event.clipboardData?.getData("text/plain");
    if (text === undefined) return;
    event.preventDefault();
    const lines = readEditorLines(editor);
    const { index, offset } = caretLine(editor);
    const parts = text.replace(/\r\n?/g, "\n").split("\n");
    const current = lines[index] ?? { bullet: true, level: 0, text: "" };
    if (parts.length === 1) {
      current.text = current.text.slice(0, offset) + parts[0] + current.text.slice(offset);
      lines[index] = current;
      writeLines(editor, lines, index, offset + parts[0].length);
      return;
    }
    const tail = current.text.slice(offset);
    current.text = current.text.slice(0, offset) + parts[0];
    const inserted = parts.slice(1).map((p) => {
      const parsed = parseNote(p)[0] ?? { bullet: current.bullet, level: current.level, text: p };
      return current.bullet && !parsed.bullet ? { bullet: true, level: current.level, text: p } : parsed;
    });
    inserted[inserted.length - 1].text += tail;
    lines.splice(index, 1, current, ...inserted);
    writeLines(editor, lines, index + inserted.length, inserted[inserted.length - 1].text.length - tail.length);
  });
}
