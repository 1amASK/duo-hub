import { escapeHtml } from "./format";
import { registerDismissibleSheet } from "./sheet-dismiss";
import {
  attachmentFile, attachmentInfo, attachmentKind, canShareFile, clampPan, classifySwipe,
  formatFileSize, noteImages, shareAttachment, zoomAt,
  type Attachment, type Transform,
} from "./attachment-data";

const svg = (paths: string): string =>
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + paths + "</svg>";
const FILE_ICON = svg('<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>');
const CLOSE_ICON = svg('<path d="M6 6l12 12M18 6L6 18"/>');
const SHARE_ICON = svg('<path d="M12 16V3M8 7l4-4 4 4"/><path d="M7 11H5v10h14V11h-2"/>');
const DOWNLOAD_ICON = svg('<path d="M12 3v13M8 12l4 4 4-4"/><path d="M5 17v4h14v-4"/>');
const EXPAND_ICON = svg('<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>');
const PREV_ICON = svg('<path d="M15 5l-7 7 7 7"/>');
const NEXT_ICON = svg('<path d="M9 5l7 7-7 7"/>');
const PLUS_ICON = svg('<path d="M12 5v14M5 12h14"/>');
const MINUS_ICON = svg('<path d="M5 12h14"/>');

export function attachmentThumbHtml(a: Attachment, day: string, attachments: readonly Attachment[]): string {
  const kind = attachmentKind(a);
  if (kind === "image") {
    const images = noteImages(attachments);
    const index = Math.max(0, images.findIndex((p) => p.id === a.id));
    const label = "Open Photo " + (index + 1) + " of " + images.length;
    return '<button type="button" class="rem-thumb-open" data-action="note-open-attachment" data-day="' + escapeHtml(day) +
      '" data-photo-id="' + escapeHtml(a.id) + '" aria-label="' + label + '" aria-haspopup="dialog" title="' + label + '">' +
      '<img src="' + escapeHtml(a.dataUrl) + '" alt="" draggable="false" />' +
      '<span class="rem-thumb-expand" aria-hidden="true">' + EXPAND_ICON + "</span></button>";
  }
  const index = attachments.findIndex((p) => p.id === a.id);
  const info = attachmentInfo(a, Math.max(0, index));
  const label = "Open File " + info.name;
  return '<button type="button" class="rem-thumb-open rem-thumb-file" data-action="note-open-attachment" data-day="' + escapeHtml(day) +
    '" data-photo-id="' + escapeHtml(a.id) + '" aria-label="' + escapeHtml(label) + '" aria-haspopup="dialog" title="' + escapeHtml(label) + '">' +
    FILE_ICON + '<span class="rem-thumb-file-name">' + escapeHtml(info.name) + "</span>" +
    '<span class="rem-thumb-expand" aria-hidden="true">' + EXPAND_ICON + "</span></button>";
}

interface Point { x: number; y: number }
let closeCurrent: (() => void) | null = null;

export function isAttachmentViewerOpen(): boolean {
  return closeCurrent !== null;
}

export function closeAttachmentViewer(): void {
  closeCurrent?.();
}

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

function button(className: string, label: string, icon: string, text = ""): HTMLButtonElement {
  const b = el("button", className);
  b.type = "button";
  b.setAttribute("aria-label", label);
  b.title = label;
  b.innerHTML = icon;
  if (text) b.appendChild(el("span", "", text));
  return b;
}

function downloadFile(file: File): void {
  const url = URL.createObjectURL(file);
  const link = el("a");
  link.href = url;
  link.download = file.name;
  link.rel = "noopener";
  link.hidden = true;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export function openAttachmentViewer(attachments: readonly Attachment[], id: string, day = ""): void {
  const selected = attachments.find((a) => a.id === id);
  if (!selected) return;
  closeAttachmentViewer();

  const isImage = attachmentKind(selected) === "image";
  const items = (isImage ? noteImages(attachments) : [selected]).map((a) => ({ ...a }));
  let index = Math.max(0, items.findIndex((a) => a.id === id));

  const panes = new Map<string, { top: number; left: number; view: string; detail: string }>();
  const paneKey = (node: HTMLElement): string =>
    JSON.stringify([node.dataset.scroll ?? "", node.dataset.scrollView ?? "", node.dataset.scrollDetail ?? ""]);
  document.querySelectorAll<HTMLElement>("#app [data-scroll]").forEach((node) => {
    panes.set(paneKey(node), {
      top: node.scrollTop, left: node.scrollLeft,
      view: node.dataset.scrollView ?? "", detail: node.dataset.scrollDetail ?? "",
    });
  });
  const windowX = window.scrollX;
  const windowY = window.scrollY;

  function restoreBackground(): void {
    document.querySelectorAll<HTMLElement>("#app [data-scroll]").forEach((node) => {
      const pos = panes.get(paneKey(node));
      if (!pos) return;
      if (node.scrollTop !== pos.top) node.scrollTop = pos.top;
      if (node.scrollLeft !== pos.left) node.scrollLeft = pos.left;
    });
    if (window.scrollX !== windowX || window.scrollY !== windowY) window.scrollTo(windowX, windowY);
  }

  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) active.blur();

  const overlay = el("div", "attachment-overlay dark " + (isImage ? "attachment-images" : "attachment-files"));
  const panel = el("div", "attachment-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.tabIndex = -1;
  overlay.appendChild(panel);

  const header = el("header", "attachment-header");
  const close = button("attachment-button glass attachment-close", isImage ? "Close Photo Viewer" : "Close File Viewer", CLOSE_ICON);
  const heading = el("div", "attachment-heading");
  const title = el("h2", "", isImage ? "Photo Viewer" : "File Viewer");
  const subtitle = el("div", "attachment-subtitle");
  heading.append(title, subtitle);
  const share = button("attachment-button glass attachment-share", "Share or Save", SHARE_ICON);
  header.append(close, heading, share);
  if (!isImage) {
    const grab = el("button", "grab");
    grab.type = "button";
    grab.setAttribute("aria-label", "Close");
    grab.title = "Close";
    panel.appendChild(grab);
  }
  panel.appendChild(header);

  const status = el("div", "attachment-status");
  status.setAttribute("role", "status");
  status.setAttribute("aria-live", "polite");

  let currentFile: File | null = null;
  let currentUrl: string | null = null;
  let closed = false;
  let sharing = false;

  function report(message: string): void {
    status.textContent = message;
  }

  async function doShare(): Promise<void> {
    if (!currentFile || sharing) return;
    sharing = true;
    report("");
    try {
      await shareAttachment(currentFile, downloadFile, navigator);
    } catch {
      if (!closed) report("Could not save this attachment. Try again.");
    } finally {
      sharing = false;
    }
  }

  function doDownload(): void {
    if (!currentFile) return;
    try {
      downloadFile(currentFile);
      report("");
    } catch {
      report("Could not download this attachment. Try again.");
    }
  }

  close.addEventListener("click", () => closeViewer());
  share.addEventListener("click", () => { void doShare(); });

  let transform: Transform = { scale: 1, x: 0, y: 0 };
  let stage: HTMLElement | null = null;
  let image: HTMLImageElement | null = null;
  let fileBody: HTMLElement | null = null;
  const pointers = new Map<number, Point>();
  let startPoint: Point = { x: 0, y: 0 };
  let startTransform: Transform = { ...transform };
  let startTime = 0;
  let moved = false;
  let multi = false;
  let pinchDistance = 0;
  let pinchCenter: Point = { x: 0, y: 0 };
  let lastTap: { time: number; point: Point } | null = null;
  let previous: HTMLButtonElement | null = null;
  let next: HTMLButtonElement | null = null;
  let zoomIn: HTMLButtonElement | null = null;
  let zoomOut: HTMLButtonElement | null = null;

  function bounds() {
    const rect = stage?.getBoundingClientRect();
    return {
      width: stage?.clientWidth ?? rect?.width ?? 0,
      height: stage?.clientHeight ?? rect?.height ?? 0,
      imageWidth: image?.offsetWidth ?? 0,
      imageHeight: image?.offsetHeight ?? 0,
    };
  }

  function relative(p: Point): Point {
    const rect = stage!.getBoundingClientRect();
    return { x: p.x - rect.left - rect.width / 2, y: p.y - rect.top - rect.height / 2 };
  }

  function apply(animate = false, offsetX = 0, offsetY = 0): void {
    transform = clampPan(transform, bounds());
    if (image) {
      image.classList.toggle("attachment-animate", animate);
      image.style.transform = "translate3d(" + (transform.x + offsetX) + "px," + (transform.y + offsetY) + "px,0) scale(" + transform.scale + ")";
      image.dataset.zoom = transform.scale.toFixed(2);
    }
    stage?.classList.toggle("zoomed", transform.scale > 1.001);
    if (zoomOut) zoomOut.disabled = transform.scale <= 1.001;
    if (zoomIn) zoomIn.disabled = transform.scale >= 5;
  }

  function updateShare(): void {
    const canShare = currentFile ? canShareFile(currentFile, navigator) : false;
    const label = canShare ? (isImage ? "Share or Save" : "Share File") : (isImage ? "Download Photo" : "Download File");
    share.setAttribute("aria-label", label);
    share.title = label;
    share.innerHTML = canShare ? SHARE_ICON : DOWNLOAD_ICON;
    share.disabled = !currentFile;
  }

  function releaseCurrent(): void {
    if (currentUrl) URL.revokeObjectURL(currentUrl);
    currentUrl = null;
    currentFile = null;
  }

  function prepare(a: Attachment, originalIndex: number): string | null {
    releaseCurrent();
    try {
      currentFile = attachmentFile(a, originalIndex);
      currentUrl = URL.createObjectURL(currentFile);
    } catch {
      currentFile = null;
      currentUrl = null;
    }
    updateShare();
    return currentUrl;
  }

  function showImage(): void {
    if (!stage) return;
    const a = items[index]!;
    const info = attachmentInfo(a, attachments.findIndex((p) => p.id === a.id));
    transform = { scale: 1, x: 0, y: 0 };
    lastTap = null;
    report("");
    subtitle.textContent = (index + 1) + " of " + items.length;
    stage.replaceChildren();
    const url = prepare(a, Math.max(0, attachments.findIndex((p) => p.id === a.id)));
    image = null;
    if (url) {
      const img = el("img", "attachment-image");
      img.alt = info.name;
      img.draggable = false;
      img.addEventListener("load", () => { if (!closed && image === img) apply(); });
      img.addEventListener("error", () => {
        if (closed || image !== img) return;
        img.hidden = true;
        stage?.appendChild(el("p", "attachment-error", "This photo can't be displayed here. Use Share or Download to open it in another app."));
      });
      img.src = url;
      image = img;
      stage.appendChild(img);
    } else {
      stage.appendChild(el("p", "attachment-error", "This attachment could not be read."));
    }
    if (previous) previous.disabled = index === 0;
    if (next) next.disabled = index === items.length - 1;
    stage.scrollTop = 0;
    apply();
  }

  function navigate(delta: number): void {
    const target = index + delta;
    if (!isImage || target < 0 || target >= items.length) {
      apply(true);
      return;
    }
    index = target;
    showImage();
  }

  function zoom(scale: number, point: Point = { x: 0, y: 0 }): void {
    transform = zoomAt(transform, scale, point.x, point.y);
    apply(true);
  }

  function pinchInfo(): { distance: number; center: Point } {
    const [a, b] = Array.from(pointers.values()) as [Point, Point];
    return {
      distance: Math.hypot(a.x - b.x, a.y - b.y),
      center: relative({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }),
    };
  }

  if (isImage) {
    panel.setAttribute("aria-label", "Photo Viewer");
    subtitle.classList.add("attachment-counter");
    subtitle.setAttribute("aria-live", "polite");
    stage = el("div", "attachment-stage");
    stage.tabIndex = 0;
    stage.setAttribute("aria-label", "Photo. Use left and right arrows to change photos.");
    panel.appendChild(stage);
    const footer = el("footer", "attachment-footer");
    const controls = el("div", "attachment-controls glass");
    previous = button("attachment-control", "Previous Photo", PREV_ICON);
    next = button("attachment-control", "Next Photo", NEXT_ICON);
    zoomOut = button("attachment-control attachment-zoom-out", "Zoom Out", MINUS_ICON);
    zoomIn = button("attachment-control attachment-zoom-in", "Zoom In", PLUS_ICON);
    previous.addEventListener("click", () => navigate(-1));
    next.addEventListener("click", () => navigate(1));
    zoomOut.addEventListener("click", () => zoom(transform.scale / 1.5));
    zoomIn.addEventListener("click", () => zoom(transform.scale * 1.5));
    const save = button("attachment-save", "Download Photo", DOWNLOAD_ICON, "Download");
    save.addEventListener("click", doDownload);
    controls.append(previous, zoomOut, zoomIn, save, next);
    footer.appendChild(controls);
    panel.append(status, footer);

    const s = stage;
    s.addEventListener("pointerdown", (event) => {
      if (event.pointerType === "mouse" && event.button !== 0) return;
      event.preventDefault();
      try { s.setPointerCapture(event.pointerId); } catch { /* Synthetic events may not support capture. */ }
      const p = { x: event.clientX, y: event.clientY };
      pointers.set(event.pointerId, p);
      if (pointers.size === 1) {
        startPoint = p;
        startTransform = { ...transform };
        startTime = performance.now();
        moved = false;
        multi = false;
      } else if (pointers.size === 2) {
        multi = true;
        moved = true;
        lastTap = null;
        const info = pinchInfo();
        pinchDistance = Math.max(1, info.distance);
        pinchCenter = info.center;
        startTransform = { ...transform };
      }
    });
    s.addEventListener("pointermove", (event) => {
      if (!pointers.has(event.pointerId)) return;
      pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
      if (pointers.size >= 2) {
        const info = pinchInfo();
        const scale = startTransform.scale * info.distance / pinchDistance;
        transform = zoomAt(startTransform, scale, pinchCenter.x, pinchCenter.y, info.center.x, info.center.y);
        apply();
        return;
      }
      const dx = event.clientX - startPoint.x;
      const dy = event.clientY - startPoint.y;
      if (Math.hypot(dx, dy) > 8) moved = true;
      if (transform.scale > 1.001) {
        transform = { scale: startTransform.scale, x: startTransform.x + dx, y: startTransform.y + dy };
        apply();
      } else if (!multi) {
        if (Math.abs(dx) > Math.abs(dy)) {
          const edge = (dx > 0 && index === 0) || (dx < 0 && index === items.length - 1);
          apply(false, edge ? dx * 0.25 : dx, 0);
        } else if (dy > 0) {
          apply(false, 0, dy);
        }
      }
    });

    const finish = (event: PointerEvent, cancelled: boolean): void => {
      if (!pointers.has(event.pointerId)) return;
      pointers.delete(event.pointerId);
      try { if (s.hasPointerCapture(event.pointerId)) s.releasePointerCapture(event.pointerId); } catch { /* Already released. */ }
      if (pointers.size > 0) {
        const remaining = Array.from(pointers.values())[0]!;
        startPoint = remaining;
        startTransform = { ...transform };
        if (pointers.size >= 2) {
          const info = pinchInfo();
          pinchDistance = Math.max(1, info.distance);
          pinchCenter = info.center;
        }
        return;
      }
      if (cancelled || multi) {
        apply(true);
        return;
      }
      const end = { x: event.clientX, y: event.clientY };
      const dx = end.x - startPoint.x;
      const dy = end.y - startPoint.y;
      const result = classifySwipe(dx, dy, transform.scale, s.clientWidth);
      if (result === "close") {
        closeViewer();
        return;
      }
      if (result === "next" || result === "previous") {
        navigate(result === "next" ? 1 : -1);
        return;
      }
      if (!moved && Math.hypot(dx, dy) <= 10 && performance.now() - startTime < 500) {
        const now = performance.now();
        if (lastTap && now - lastTap.time < 350 && Math.hypot(end.x - lastTap.point.x, end.y - lastTap.point.y) < 35) {
          lastTap = null;
          if (transform.scale > 1.001) transform = { scale: 1, x: 0, y: 0 };
          else transform = zoomAt(transform, 2.5, relative(end).x, relative(end).y);
          apply(true);
          return;
        }
        lastTap = { time: now, point: end };
      } else {
        lastTap = null;
      }
      apply(true);
    };
    s.addEventListener("pointerup", (event) => finish(event, false));
    s.addEventListener("pointercancel", (event) => finish(event, true));
    s.addEventListener("dragstart", (event) => event.preventDefault());
    s.addEventListener("contextmenu", (event) => event.preventDefault());
    showImage();
  } else {
    const originalIndex = Math.max(0, attachments.findIndex((p) => p.id === selected.id));
    const info = attachmentInfo(selected, originalIndex);
    panel.setAttribute("aria-label", "File Viewer");
    // The header remains a viewer title; the original file name is shown unchanged below.
    title.textContent = info.kind === "pdf" ? "PDF Viewer" : "File Viewer";
    subtitle.textContent = info.typeLabel;
    const fileHead = el("div", "attachment-file-head");
    const fileIcon = el("div", "attachment-file-icon");
    fileIcon.innerHTML = FILE_ICON;
    const details = el("div", "attachment-file-details");
    details.append(
      el("h3", "attachment-file-name", info.name),
      el("p", "attachment-file-meta", info.typeLabel + " · " + info.mimeType + " · " + formatFileSize(info.size)),
    );
    fileHead.append(fileIcon, details);
    panel.appendChild(fileHead);
    fileBody = el("div", "attachment-file-body");
    const url = prepare(selected, originalIndex);
    if (!url) {
      fileBody.appendChild(el("p", "attachment-error", "This attachment could not be read."));
    } else if (info.kind === "pdf") {
      panel.classList.add("attachment-pdf-panel");
      const frame = el("iframe", "attachment-pdf");
      frame.title = "PDF: " + info.name;
      frame.addEventListener("load", () => {
        if (closed) return;
        try {
          frame.contentDocument?.addEventListener("keydown", onKey);
        } catch { /* Some browsers isolate their built-in PDF viewer. */ }
      });
      frame.src = url;
      fileBody.appendChild(frame);
    } else {
      panel.classList.add("attachment-generic-panel");
      const generic = el("div", "attachment-generic");
      const icon = el("div", "attachment-generic-icon glass");
      icon.innerHTML = FILE_ICON;
      generic.append(
        icon,
        el("p", "attachment-generic-name", info.name),
        el("p", "attachment-generic-size", formatFileSize(info.size)),
        el("p", "attachment-generic-hint", "Share or download this file to open it in another app."),
      );
      fileBody.appendChild(generic);
    }
    panel.appendChild(fileBody);
    const actions = el("footer", "attachment-file-actions");
    const shareAction = button("attachment-action attachment-primary", "Share or Save File", SHARE_ICON,
      currentFile && canShareFile(currentFile, navigator) ? "Share/Save" : "Save File");
    const download = button("attachment-action glass", "Download File", DOWNLOAD_ICON, "Download");
    shareAction.disabled = !currentFile;
    download.disabled = !currentFile;
    shareAction.addEventListener("click", () => { void doShare(); });
    download.addEventListener("click", doDownload);
    if (currentFile && canShareFile(currentFile, navigator)) actions.append(shareAction, download);
    else actions.append(download);
    panel.append(status, actions);
    overlay.addEventListener("click", (event) => {
      if (event.target === overlay) closeViewer();
    });
  }

  function focusables(): HTMLElement[] {
    return Array.from(panel.querySelectorAll<HTMLElement>('button:not(:disabled), iframe, [tabindex="0"]'))
      .filter((node) => !node.hidden && node.getClientRects().length > 0);
  }

  function onKey(event: KeyboardEvent): void {
    if (closed) return;
    if (event.key === "Escape" || event.key === "Esc") {
      event.preventDefault();
      event.stopImmediatePropagation();
      closeViewer();
      return;
    }
    if (event.key === "Tab") {
      const nodes = focusables();
      if (!nodes.length) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      const focused = document.activeElement;
      if (event.shiftKey && (focused === first || !panel.contains(focused))) {
        event.preventDefault();
        last.focus({ preventScroll: true });
      } else if (!event.shiftKey && (focused === last || !panel.contains(focused))) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
      event.stopPropagation();
      return;
    }
    if (isImage) {
      if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
        event.preventDefault();
        navigate(event.key === "ArrowRight" ? 1 : -1);
      } else if (event.key === "+" || event.key === "=") {
        event.preventDefault();
        zoom(transform.scale * 1.5);
      } else if (event.key === "-") {
        event.preventDefault();
        zoom(transform.scale / 1.5);
      } else if (event.key === "0") {
        zoom(1);
      }
    }
    if (["ArrowUp", "ArrowDown", "PageUp", "PageDown", "Home", "End", " "].includes(event.key)) {
      const target = event.target;
      const buttonKey = event.key === " " && target instanceof Element && target.closest("button");
      const inFile = target instanceof Element && fileBody?.contains(target);
      if (!buttonKey && !inFile) event.preventDefault();
    }
    event.stopPropagation();
  }

  function canScrollFile(target: EventTarget | null, dy: number): boolean {
    if (!fileBody || !(target instanceof Element) || !overlay.contains(target)) return false;
    let node: Element | null = target;
    while (node && overlay.contains(node)) {
      if (node instanceof HTMLElement) {
        const overflow = getComputedStyle(node).overflowY;
        if (overflow === "auto" || overflow === "scroll") {
          if ((dy > 0 && node.scrollTop + node.clientHeight < node.scrollHeight - 1) || (dy < 0 && node.scrollTop > 0)) return true;
        }
      }
      node = node.parentElement;
    }
    return false;
  }

  let touchY = 0;
  function onTouchStart(event: TouchEvent): void {
    touchY = event.touches[0]?.clientY ?? 0;
  }
  function onTouchMove(event: TouchEvent): void {
    const y = event.touches[0]?.clientY ?? touchY;
    const dy = touchY - y;
    touchY = y;
    if (event.touches.length === 1 && canScrollFile(event.target, dy)) return;
    if (event.cancelable) event.preventDefault();
  }
  function onWheel(event: WheelEvent): void {
    if (isImage && stage && event.target instanceof Node && stage.contains(event.target) && event.ctrlKey) {
      if (event.cancelable) event.preventDefault();
      zoom(transform.scale * Math.exp(-event.deltaY * 0.01), relative({ x: event.clientX, y: event.clientY }));
      return;
    }
    if (!canScrollFile(event.target, event.deltaY) && event.cancelable) event.preventDefault();
  }
  function onScroll(event: Event): void {
    const target = event.target;
    if (target === document || target === window ||
        (target instanceof HTMLElement && target.matches("#app [data-scroll]"))) restoreBackground();
  }
  function onGesture(event: Event): void {
    if (event.cancelable) event.preventDefault();
  }
  function onResize(): void {
    if (isImage) apply();
  }
  function onFocus(event: FocusEvent): void {
    if (!closed && event.target instanceof Node && !overlay.contains(event.target)) {
      close.focus({ preventScroll: true });
    }
  }
  function onHashChange(): void {
    closeViewer();
  }

  const background: HTMLElement[] = [];
  for (const child of Array.from(document.body.children)) {
    if (child instanceof HTMLElement && !child.inert && child.tagName !== "SCRIPT") {
      child.inert = true;
      background.push(child);
    }
  }
  document.documentElement.classList.add("attachment-scroll-locked");
  document.body.classList.add("attachment-scroll-locked");
  document.body.appendChild(overlay);

  window.addEventListener("keydown", onKey, true);
  window.addEventListener("touchstart", onTouchStart, { passive: true, capture: true });
  window.addEventListener("touchmove", onTouchMove, { passive: false, capture: true });
  window.addEventListener("wheel", onWheel, { passive: false, capture: true });
  window.addEventListener("scroll", onScroll, true);
  window.addEventListener("resize", onResize);
  window.addEventListener("hashchange", onHashChange);
  document.addEventListener("focusin", onFocus);
  overlay.addEventListener("gesturestart", onGesture);
  overlay.addEventListener("gesturechange", onGesture);

  function closeViewer(): void {
    if (closed) return;
    closed = true;
    closeCurrent = null;
    window.removeEventListener("keydown", onKey, true);
    window.removeEventListener("touchstart", onTouchStart, true);
    window.removeEventListener("touchmove", onTouchMove, true);
    window.removeEventListener("wheel", onWheel, true);
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("resize", onResize);
    window.removeEventListener("hashchange", onHashChange);
    document.removeEventListener("focusin", onFocus);
    overlay.remove();
    releaseCurrent();
    pointers.clear();
    for (const node of background) node.inert = false;
    document.documentElement.classList.remove("attachment-scroll-locked");
    document.body.classList.remove("attachment-scroll-locked");
    restoreBackground();
    const trigger = Array.from(document.querySelectorAll<HTMLElement>('[data-action="note-open-attachment"]'))
      .find((node) => node.dataset.photoId === id && (!day || node.dataset.day === day));
    trigger?.focus({ preventScroll: true });
    restoreBackground();
  }

  closeCurrent = closeViewer;
  if (!isImage) registerDismissibleSheet(panel, closeViewer);
  overlay.scrollTop = 0;
  panel.scrollTop = 0;
  panel.querySelectorAll<HTMLElement>("*").forEach((child) => {
    if (child.scrollTop) child.scrollTop = 0;
    if (child.scrollLeft) child.scrollLeft = 0;
  });
  close.focus({ preventScroll: true });
  restoreBackground();
}
