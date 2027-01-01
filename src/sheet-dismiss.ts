interface Gesture {
  sheet: HTMLElement;
  layer: HTMLElement;
  backdrop: HTMLElement | null;
  key: string;
  pointerId: number;
  pointerType: string;
  startX: number;
  startY: number;
  dy: number;
  header: boolean;
  atTop: boolean;
  dragging: boolean;
  samples: { y: number; time: number }[];
  close: () => void;
}

const customClosers = new WeakMap<HTMLElement, () => void>();
let gesture: Gesture | null = null;
let installed = false;
let closing = false;
let suppressUntil = 0;
let hapticCallback: (() => void) | null = null;
const animations = new WeakMap<HTMLElement, number>();
let animationId = 0;

const SHEETS = ".sheet-layer .sheet, .rem-form-layer .rem-form, .attachment-files .attachment-panel";
const HEADERS = ".grab, .sheet-top, .rem-form-top, .attachment-header";

export function isSheetDragging(): boolean {
  return Boolean(gesture?.dragging) || closing;
}

export function shouldDismissSheet(distance: number, height: number, velocity: number): boolean {
  return distance >= height * 0.25 || (distance >= 20 && velocity >= 0.5);
}

export function registerDismissibleSheet(sheet: HTMLElement, close: () => void): void {
  customClosers.set(sheet, close);
  installSheetDismiss();
}

function reduced(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function keyOf(sheet: HTMLElement): string {
  const layer = sheet.parentElement;
  const kind = layer?.classList.contains("attachment-overlay") ? "attachment"
    : layer?.classList.contains("rem-form-layer") ? "form" : "sheet";
  return JSON.stringify([kind, sheet.getAttribute("aria-label") ?? "", sheet.dataset.sheetKey ?? "", sheet.dataset.action ?? ""]);
}

function backdropOf(layer: HTMLElement): HTMLElement | null {
  if (layer.classList.contains("attachment-overlay")) return layer;
  return layer.querySelector<HTMLElement>(":scope > .dim, :scope > .rem-dim");
}

function resolve(g: Gesture): boolean {
  if (g.sheet.isConnected) return true;
  if (g.layer.classList.contains("attachment-overlay")) return false;
  const next = Array.from(document.querySelectorAll<HTMLElement>(SHEETS)).find((s) => keyOf(s) === g.key);
  if (!next?.parentElement) return false;
  g.sheet = next;
  g.layer = next.parentElement;
  g.backdrop = backdropOf(g.layer);
  return true;
}

function atTop(target: Element, sheet: HTMLElement): boolean {
  let node: Element | null = target;
  while (node) {
    if (node instanceof HTMLElement && node.scrollTop > 1) return false;
    if (node === sheet) return true;
    node = node.parentElement;
  }
  return sheet.scrollTop <= 1;
}

function hasSelection(): boolean {
  const selection = window.getSelection();
  return Boolean(selection && !selection.isCollapsed && selection.toString().length > 0);
}

function paint(g: Gesture, dy: number): void {
  if (!resolve(g)) return;
  const height = g.sheet.offsetHeight || 400;
  g.sheet.style.transform = "translate3d(0," + dy + "px,0)";
  if (g.backdrop) {
    if (g.backdrop === g.layer) {
      // Fade only the attachment overlay's background color and blur, leaving it as a separate surface.
      g.backdrop.style.backgroundColor = "rgba(0,0,0," + (0.66 * Math.max(0, 1 - dy / height)).toFixed(3) + ")";
      const blur = "blur(" + (6 * Math.max(0, 1 - dy / height)).toFixed(2) + "px)";
      g.backdrop.style.backdropFilter = blur;
      g.backdrop.style.setProperty("-webkit-backdrop-filter", blur);
    } else {
      g.backdrop.style.opacity = String(Math.max(0, 1 - dy / height));
    }
  }
}

function clear(g: Gesture): void {
  if (!resolve(g)) return;
  animations.delete(g.sheet);
  g.sheet.style.transform = "";
  g.sheet.style.transition = "";
  g.sheet.classList.remove("sheet-dragging");
  if (g.backdrop) {
    g.backdrop.style.transition = "";
    if (g.backdrop === g.layer) {
      g.backdrop.style.backgroundColor = "";
      g.backdrop.style.backdropFilter = "";
      g.backdrop.style.removeProperty("-webkit-backdrop-filter");
    } else {
      g.backdrop.style.opacity = "";
    }
  }
}

function releasePointer(g: Gesture): void {
  try {
    if (g.sheet.hasPointerCapture(g.pointerId)) g.sheet.releasePointerCapture(g.pointerId);
  } catch { /* The pointer may already have been released. */ }
}

function finishAnimation(g: Gesture, dismiss: boolean): void {
  releasePointer(g);
  if (!resolve(g)) return;
  const sheet = g.sheet;
  const id = ++animationId;
  animations.set(sheet, id);
  sheet.classList.remove("sheet-dragging");
  const finish = (): void => {
    if (g.sheet.isConnected && animations.get(g.sheet) !== id) {
      if (dismiss) closing = false;
      return;
    }
    if (dismiss) closing = false;
    if (!resolve(g)) {
      if (dismiss) closing = false;
      return;
    }
    if (dismiss) {
      g.close();
    } else {
      clear(g);
    }
  };
  if (reduced()) {
    finish();
    return;
  }
  const duration = dismiss ? 200 : 280;
  sheet.style.transition = "transform " + duration + "ms " + (dismiss ? "cubic-bezier(.4,0,1,1)" : "cubic-bezier(.22,1.2,.36,1)");
  if (g.backdrop) {
    g.backdrop.style.transition = g.backdrop === g.layer
      ? "background-color " + duration + "ms ease, backdrop-filter " + duration + "ms ease"
      : "opacity " + duration + "ms ease";
  }
  if (dismiss) {
    closing = true;
    const top = g.sheet.getBoundingClientRect().top;
    paint(g, g.dy + Math.max(g.sheet.offsetHeight, window.innerHeight - top));
  } else {
    paint(g, 0);
  }
  window.setTimeout(finish, duration);
}

function cancel(): void {
  const g = gesture;
  gesture = null;
  if (g?.dragging) finishAnimation(g, false);
}

function onDown(event: PointerEvent): void {
  if (!event.isPrimary) {
    cancel();
    return;
  }
  if (closing) return;
  if (gesture) cancel();
  if (event.button !== 0 || !(event.target instanceof Element)) return;
  const target = event.target;
  const sheet = target.closest<HTMLElement>(SHEETS);
  if (!sheet?.parentElement) return;

  const grab = target.closest(".grab");
  const localTop = event.clientY - sheet.getBoundingClientRect().top;
  const header = Boolean(target.closest(HEADERS)) || (target === sheet && localTop <= 20);
  if (!grab) {
    if (target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false']), iframe, canvas, [role='slider']")) return;
    if (header && target.closest("button, a, [role='button']")) return;
  }

  const layer = sheet.parentElement;
  const backdrop = backdropOf(layer);
  const custom = customClosers.get(sheet);
  const closer = layer.querySelector<HTMLElement>(":scope > .dim[data-action], :scope > .rem-dim[data-action]");

  const g: Gesture = {
    sheet, layer, backdrop, key: keyOf(sheet),
    pointerId: event.pointerId,
    pointerType: event.pointerType,
    startX: event.clientX,
    startY: event.clientY,
    dy: 0,
    header,
    atTop: atTop(target, sheet),
    dragging: false,
    samples: [{ y: event.clientY, time: performance.now() }],
    close: () => {
      if (!resolve(g)) return;
      const currentCustom = customClosers.get(g.sheet);
      if (currentCustom) {
        currentCustom();
        return;
      }
      const action = g.layer.querySelector<HTMLElement>(":scope > .dim[data-action], :scope > .rem-dim[data-action]");
      action?.click();
    },
  };
  if (!custom && !closer) return;
  if (!header && hasSelection()) return;
  gesture = g;
}

function update(g: Gesture, x: number, y: number): void {
  if (!resolve(g)) {
    gesture = null;
    return;
  }
  const dx = x - g.startX;
  const dy = y - g.startY;
  if (!g.dragging) {
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) return;
    if (Math.abs(dx) > Math.abs(dy) || dy < 0) {
      gesture = null;
      return;
    }
    if (!g.header && (!g.atTop || hasSelection())) {
      gesture = null;
      return;
    }
    // Mouse drags within content remain available for selecting text.
    if (!g.header && g.pointerType === "mouse") {
      gesture = null;
      return;
    }
    g.dragging = true;
    animations.delete(g.sheet);
    g.sheet.classList.add("sheet-dragging");
    g.sheet.style.transition = "none";
    if (g.backdrop) g.backdrop.style.transition = "none";
    try { g.sheet.setPointerCapture(g.pointerId); } catch { /* Window listeners still receive the gesture. */ }
  }
  g.dy = Math.max(0, dy);
  const now = performance.now();
  g.samples.push({ y, time: now });
  while (g.samples.length > 2 && now - g.samples[0]!.time > 120) g.samples.shift();
  paint(g, g.dy);
}

function onMove(event: PointerEvent): void {
  const g = gesture;
  if (!g || event.pointerId !== g.pointerId) return;
  update(g, event.clientX, event.clientY);
  if (gesture?.dragging && event.cancelable && event.pointerType !== "touch") event.preventDefault();
}

function onTouchMove(event: TouchEvent): void {
  const g = gesture;
  if (!g || g.pointerType !== "touch") return;
  if (event.touches.length !== 1) {
    cancel();
    return;
  }
  const t = event.touches[0]!;
  const dx = t.clientX - g.startX;
  const dy = t.clientY - g.startY;
  const downward = dy > 0 && dy > Math.abs(dx);
  if ((g.dragging || (downward && (g.header || g.atTop))) && event.cancelable) event.preventDefault();
}

function onUp(event: PointerEvent): void {
  const g = gesture;
  if (!g || event.pointerId !== g.pointerId) return;
  gesture = null;
  if (!g.dragging) return;
  const dy = Math.max(0, event.clientY - g.startY);
  const now = performance.now();
  const last = g.samples[g.samples.length - 1]!;
  let first = g.samples[0]!;
  for (const sample of g.samples) {
    if (now - sample.time <= 120) {
      first = sample;
      break;
    }
  }
  const elapsed = Math.max(1, now - first.time);
  const velocity = now - last.time > 120 ? 0 : (event.clientY - first.y) / elapsed;
  suppressUntil = now + 500;
  g.dy = dy;
  const height = g.sheet.offsetHeight || 400;
  const dismiss = shouldDismissSheet(dy, height, velocity);
  if (dismiss) hapticCallback?.();
  finishAnimation(g, dismiss);
}

function onCancel(event: PointerEvent): void {
  if (gesture && event.pointerId === gesture.pointerId) cancel();
}

function onClick(event: MouseEvent): void {
  const target = event.target;
  if (!(target instanceof Element)) {
    return;
  }
  if (suppressUntil && performance.now() <= suppressUntil && event.detail !== 0 &&
      target.closest(".sheet-layer, .rem-form-layer, .attachment-overlay")) {
    suppressUntil = 0;
    event.preventDefault();
    event.stopImmediatePropagation();
    return;
  }
  const grab = target.closest<HTMLElement>(".grab");
  const sheet = grab?.closest<HTMLElement>(SHEETS);
  if (!sheet?.parentElement || closing) return;
  event.preventDefault();
  event.stopPropagation();
  const custom = customClosers.get(sheet);
  if (custom) custom();
  else sheet.parentElement.querySelector<HTMLElement>(":scope > .dim[data-action], :scope > .rem-dim[data-action]")?.click();
}

export function installSheetDismiss(haptic?: () => void): void {
  if (haptic) hapticCallback = haptic;
  if (installed) return;
  installed = true;
  window.addEventListener("pointerdown", (event) => {
    suppressUntil = 0;
    onDown(event);
  }, true);
  window.addEventListener("pointermove", onMove, { capture: true, passive: false });
  window.addEventListener("pointerup", onUp, true);
  window.addEventListener("pointercancel", onCancel, true);
  window.addEventListener("touchmove", onTouchMove, { capture: true, passive: false });
  window.addEventListener("click", onClick, true);
  document.addEventListener("selectstart", (event) => {
    if (event.target instanceof Element && event.target.closest(".grab")) event.preventDefault();
    else if (gesture?.dragging) event.preventDefault();
  });
  document.addEventListener("dragstart", (event) => {
    if (gesture && event.target instanceof Element && gesture.sheet.contains(event.target)) event.preventDefault();
  });
}

/** Preserve an in-progress drag when the app redraws the same sheet. */
export function restoreSheetDragPosition(): void {
  const g = gesture;
  if (g?.dragging && resolve(g)) {
    g.sheet.classList.add("sheet-dragging");
    g.sheet.style.transition = "none";
    paint(g, g.dy);
  }
}
