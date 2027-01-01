interface Position {
  top: number;
  left: number;
  identity?: string;
}

function identity(node: HTMLElement): string {
  return JSON.stringify([node.dataset.scrollView ?? "", node.dataset.scrollDetail ?? "", node.dataset.scrollWide ?? ""]);
}

function lockedPosition(lock: Lock, node: HTMLElement): Position | undefined {
  const pos = lock.panes.get(node.dataset.scroll ?? "");
  if (!pos || pos.identity !== identity(node)) return undefined;
  return pos;
}

interface Lock {
  tab: string;
  panes: Map<string, Position>;
  x: number;
  y: number;
}

const LAYER = ".sheet-layer, .rem-form-layer";
let locked: Lock | null = null;
let before: Lock | null = null;
let sheetPositions = new Map<string, Position>();
let rootElement: HTMLElement | null = null;
let hooked = false;
let lastX = 0;
let lastY = 0;

function layers(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(LAYER));
}

function background(root: ParentNode, node: Element): boolean {
  return root.contains(node) && !node.closest(LAYER);
}

function readBackground(root: HTMLElement, tab: string): Lock {
  const panes = new Map<string, Position>();
  root.querySelectorAll<HTMLElement>("[data-scroll]").forEach((node) => {
    if (background(root, node)) panes.set(node.dataset.scroll ?? "", { top: node.scrollTop, left: node.scrollLeft, identity: identity(node) });
  });
  return { tab, panes, x: window.scrollX, y: window.scrollY };
}

function restoreBackground(root: HTMLElement, lock: Lock, tab: string): void {
  if (lock.tab !== tab) return;
  root.querySelectorAll<HTMLElement>("[data-scroll]").forEach((node) => {
    if (!background(root, node)) return;
    const pos = lock.panes.get(node.dataset.scroll ?? "");
    if (pos) {
      node.scrollTop = pos.top;
      node.scrollLeft = pos.left;
    }
  });
  if (window.scrollX !== lock.x || window.scrollY !== lock.y) window.scrollTo(lock.x, lock.y);
}

function keyFor(sheet: HTMLElement, index: number, mainKey: string): string {
  if (sheet.closest(".rem-form-layer")) {
    return "form:" + (sheet.getAttribute("data-action") ?? "") + ":" + (sheet.getAttribute("aria-label") ?? "");
  }
  return "sheet:" + (mainKey || sheet.getAttribute("aria-label") || String(index));
}

function activeSheet(): HTMLElement | null {
  if (!rootElement) return null;
  const all = layers(rootElement);
  const layer = all.filter((l) => l.classList.contains("rem-form-layer")).pop() ?? all.pop();
  return layer?.querySelector<HTMLElement>(".sheet, .rem-form") ?? null;
}

function scrollable(el: HTMLElement, axis: "x" | "y"): boolean {
  const style = getComputedStyle(el);
  const overflow = axis === "x" ? style.overflowX : style.overflowY;
  return overflow === "auto" || overflow === "scroll";
}

/** Allow movement only within the active sheet or one of its own scrollable contents. */
function canMove(target: EventTarget | null, dx: number, dy: number): boolean {
  const sheet = activeSheet();
  if (!sheet || !(target instanceof Element) || !sheet.contains(target)) return false;
  const horizontal = Math.abs(dx) > Math.abs(dy);
  let el: Element | null = target;
  while (el) {
    if (el instanceof HTMLElement) {
      if (horizontal && scrollable(el, "x")) {
        if ((dx > 0 && el.scrollLeft + el.clientWidth < el.scrollWidth - 1) || (dx < 0 && el.scrollLeft > 0)) return true;
      }
      if (!horizontal && scrollable(el, "y")) {
        if ((dy > 0 && el.scrollTop + el.clientHeight < el.scrollHeight - 1) || (dy < 0 && el.scrollTop > 0)) return true;
      }
    }
    if (el === sheet) break;
    el = el.parentElement;
  }
  return false;
}

function hook(): void {
  if (hooked) return;
  hooked = true;
  document.addEventListener("touchstart", (event) => {
    const t = event.touches[0];
    if (t) {
      lastX = t.clientX;
      lastY = t.clientY;
    }
  }, { passive: true, capture: true });

  // iOS can still scroll the page behind an overlay despite overflow and overscroll-behavior.
  document.addEventListener("touchmove", (event) => {
    if (!locked || event.touches.length !== 1) return;
    const t = event.touches[0];
    const dx = lastX - t.clientX;
    const dy = lastY - t.clientY;
    lastX = t.clientX;
    lastY = t.clientY;
    if (dx === 0 && dy === 0) return;
    if (!canMove(event.target, dx, dy) && event.cancelable) event.preventDefault();
  }, { passive: false, capture: true });

  document.addEventListener("wheel", (event) => {
    if (!locked || event.ctrlKey) return;
    if (!canMove(event.target, event.deltaX, event.deltaY) && event.cancelable) event.preventDefault();
  }, { passive: false, capture: true });

  document.addEventListener("keydown", (event) => {
    if (!locked) return;
    const keys = ["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "];
    if (!keys.includes(event.key)) return;
    const sheet = activeSheet();
    if (sheet && event.target instanceof Node && sheet.contains(event.target)) return;
    event.preventDefault();
  });

  document.addEventListener("scroll", (event) => {
    if (!locked || !rootElement) return;
    const target = event.target;
    if (target instanceof HTMLElement && target.matches("[data-scroll]") && background(rootElement, target)) {
      const pos = lockedPosition(locked, target);
      if (pos) {
        if (target.scrollTop !== pos.top) target.scrollTop = pos.top;
        if (target.scrollLeft !== pos.left) target.scrollLeft = pos.left;
      }
    }
  }, true);
}

function setLocked(value: boolean): void {
  document.documentElement.classList.toggle("sheet-scroll-locked", value);
  document.body.classList.toggle("sheet-scroll-locked", value);
}

export function discardSheetScrollLocks(): void {
  locked = null;
  before = null;
  sheetPositions = new Map();
  setLocked(false);
}

export function beforeSheetRender(root: HTMLElement, tab: string): void {
  rootElement = root;
  hook();
  before = locked ? null : readBackground(root, tab);
  if (locked) {
    layers(root).forEach((layer, index) => {
      layer.querySelectorAll<HTMLElement>(".sheet, .rem-form").forEach((sheet) => {
        const key = keyFor(sheet, index, sheet.dataset.sheetKey ?? "");
        sheetPositions.set(key, { top: sheet.scrollTop, left: sheet.scrollLeft });
      });
    });
  }
}

export function afterSheetRender(root: HTMLElement, tab: string, mainKey: string): void {
  rootElement = root;
  const sheets: { element: HTMLElement; key: string }[] = [];
  layers(root).forEach((layer, index) => {
    layer.querySelectorAll<HTMLElement>(".sheet, .rem-form").forEach((sheet) => {
      if (!sheet.closest(".rem-form-layer")) sheet.dataset.sheetKey = mainKey;
      sheets.push({ element: sheet, key: keyFor(sheet, index, mainKey) });
    });
  });

  if (sheets.length > 0) {
    if (!locked) locked = before ?? readBackground(root, tab);
    else if (locked.tab !== tab) locked = readBackground(root, tab);
    setLocked(true);
    restoreBackground(root, locked, tab);
    const next = new Map<string, Position>();
    for (const { element, key } of sheets) {
      const previous = sheetPositions.get(key);
      if (previous) {
        element.scrollTop = previous.top;
        element.scrollLeft = previous.left;
      } else {
        element.scrollTop = 0;
        element.scrollLeft = 0;
        element.querySelectorAll<HTMLElement>("*").forEach((child) => {
          if (child.scrollTop) child.scrollTop = 0;
          if (child.scrollLeft) child.scrollLeft = 0;
        });
      }
      next.set(key, { top: element.scrollTop, left: element.scrollLeft });
    }
    sheetPositions = next;
  } else if (locked) {
    const previous = locked;
    locked = null;
    setLocked(false);
    sheetPositions = new Map();
    restoreBackground(root, previous, tab);
  }
  before = null;
}
