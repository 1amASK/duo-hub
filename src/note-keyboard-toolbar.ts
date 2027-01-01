const EDITOR_ID = "work-note-textarea";
const KEYBOARD_THRESHOLD = 120;
const GAP = 8;

/** Keep the work notes toolbar above the on-screen keyboard. */
export function bindNoteKeyboardToolbar(root: HTMLElement): void {
  const viewport = window.visualViewport;
  if (!viewport) return;

  let floating: { toolbar: HTMLElement; overlay: HTMLElement; placeholder: HTMLElement; style: string | null } | null = null;
  let frame = 0;
  let revealCaret = false;
  let baselineWidth = window.innerWidth;
  let baselineHeight = Math.max(window.innerHeight, document.documentElement.clientHeight, viewport.height);

  const editorFocused = (editor: HTMLElement | null): editor is HTMLElement =>
    Boolean(editor && editor.isConnected && document.activeElement && editor.contains(document.activeElement));

  function restore(): void {
    if (!floating) return;
    const { toolbar, overlay, placeholder, style } = floating;
    floating = null;
    toolbar.classList.remove("note-toolbar-floating");
    if (style === null) toolbar.removeAttribute("style");
    else toolbar.setAttribute("style", style);
    if (placeholder.isConnected) placeholder.replaceWith(toolbar);
    else toolbar.remove();
    overlay.remove();
  }

  function keepCaretVisible(editor: HTMLElement, toolbar: HTMLElement): void {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return;
    const range = selection.getRangeAt(selection.rangeCount - 1);
    if (!editor.contains(range.startContainer)) return;

    let rect: DOMRect | undefined;
    const caret = range.cloneRange();
    caret.collapse(false);
    rect = Array.from(caret.getClientRects()).find((r) => r.height > 0);
    if (!rect) {
      const node = caret.startContainer;
      const element = node instanceof Element ? node : node.parentElement;
      rect = (element?.closest(".note-line") ?? element ?? editor).getBoundingClientRect();
    }
    if (!rect || rect.height === 0) return;

    const scroller = editor.closest<HTMLElement>(".content, .pane");
    if (!scroller) return;
    const bounds = scroller.getBoundingClientRect();
    const top = Math.max(viewport!.offsetTop, bounds.top) + GAP;
    const bottom = Math.min(viewport!.offsetTop + viewport!.height, toolbar.getBoundingClientRect().top, bounds.bottom) - GAP;
    if (rect.bottom > bottom) scroller.scrollTop += rect.bottom - bottom;
    else if (rect.top < top) scroller.scrollTop -= top - rect.top;
  }

  function update(): void {
    frame = 0;
    const editor = document.getElementById(EDITOR_ID);
    const focused = editorFocused(editor);

    if (floating && (!floating.placeholder.isConnected || !floating.toolbar.isConnected)) restore();

    const unzoomed = viewport!.scale <= 1.05;
    if (Math.abs(window.innerWidth - baselineWidth) > 1) {
      baselineWidth = window.innerWidth;
      baselineHeight = Math.max(window.innerHeight, document.documentElement.clientHeight, viewport!.height);
    }

    const layoutHeight = Math.max(window.innerHeight, document.documentElement.clientHeight);
    const fullHeight = Math.max(baselineHeight, layoutHeight);
    const keyboardOpen = focused && unzoomed && fullHeight - viewport!.height > KEYBOARD_THRESHOLD;

    if (!keyboardOpen) {
      restore();
      if (unzoomed) {
        // Do not replace the full height with an intermediate height while the keyboard closes.
        if (!focused && baselineHeight - viewport!.height <= KEYBOARD_THRESHOLD) {
          baselineHeight = Math.max(viewport!.height, window.innerHeight);
        } else if (viewport!.height >= baselineHeight) {
          baselineHeight = viewport!.height;
        }
      }
      return;
    }

    if (!floating) {
      const toolbar = root.querySelector<HTMLElement>(".rem-note-card .note-toolbar");
      if (!toolbar) return;
      const computed = getComputedStyle(toolbar);
      const placeholder = document.createElement("div");
      placeholder.className = "note-toolbar-placeholder";
      placeholder.setAttribute("aria-hidden", "true");
      placeholder.style.height = toolbar.getBoundingClientRect().height + "px";
      placeholder.style.margin = computed.margin;
      placeholder.style.flex = "none";
      const overlay = document.createElement("div");
      overlay.className = "note-toolbar-overlay";
      floating = { toolbar, overlay, placeholder, style: toolbar.getAttribute("style") };
      toolbar.before(placeholder);
      toolbar.classList.add("note-toolbar-floating");
      // Keep the toolbar outside every app container, including transformed or scrolling ones.
      overlay.appendChild(toolbar);
      document.body.appendChild(overlay);
      revealCaret = true;
    }

    const toolbar = floating.toolbar;
    const styles = getComputedStyle(document.documentElement);
    const safeLeft = parseFloat(styles.getPropertyValue("--safe-left")) || 0;
    const safeRight = parseFloat(styles.getPropertyValue("--safe-right")) || 0;

    // Center over the keyboard, which spans the full visible width.
    // The body-level overlay sits above the navigation rail if the two overlap.
    const inset = GAP + Math.max(safeLeft, safeRight);
    const available = Math.max(0, viewport!.width - 2 * inset);
    const width = window.innerWidth >= 700 ? Math.min(available, 560) : available;
    const center = viewport!.offsetLeft + viewport!.width / 2;
    toolbar.style.left = (center - width / 2) + "px";
    toolbar.style.width = width + "px";
    const desiredTop = Math.max(
      viewport!.offsetTop + GAP,
      viewport!.offsetTop + viewport!.height - toolbar.getBoundingClientRect().height - GAP,
    );
    toolbar.style.top = Math.round(desiredTop) + "px";

    if (revealCaret) {
      revealCaret = false;
      keepCaretVisible(editor!, toolbar);
    }
  }

  function schedule(reveal = false): void {
    if (reveal && floating) revealCaret = true;
    if (!frame) frame = window.requestAnimationFrame(update);
  }

  viewport.addEventListener("resize", () => schedule(true));
  viewport.addEventListener("scroll", () => schedule());
  window.addEventListener("resize", () => schedule());
  window.addEventListener("orientationchange", () => {
    baselineWidth = window.innerWidth;
    baselineHeight = Math.max(window.innerHeight, document.documentElement.clientHeight, viewport.height);
    schedule();
  });
  window.addEventListener("pageshow", () => schedule());
  // Inner pane scroll events do not bubble, so capture them at the document.
  const onScroll = (): void => {
    if (floating || editorFocused(document.getElementById(EDITOR_ID))) schedule();
  };
  document.addEventListener("scroll", onScroll, { capture: true, passive: true });
  window.addEventListener("scroll", onScroll, { passive: true });
  document.addEventListener("touchend", () => { if (floating) schedule(); }, { passive: true });
  document.addEventListener("touchcancel", () => { if (floating) schedule(); }, { passive: true });

  document.addEventListener("focusin", (event) => {
    const editor = document.getElementById(EDITOR_ID);
    if (editor && event.target instanceof Node && editor.contains(event.target) && !floating) {
      baselineWidth = window.innerWidth;
      baselineHeight = Math.max(window.innerHeight, document.documentElement.clientHeight, viewport.height);
    }
    schedule();
  });
  document.addEventListener("focusout", () => schedule());
  root.addEventListener("input", (event) => {
    if (floating && event.target instanceof Node && document.getElementById(EDITOR_ID)?.contains(event.target)) {
      schedule(true);
    }
  });

  const observer = new MutationObserver(() => {
    if (floating && (!floating.placeholder.isConnected || !floating.toolbar.isConnected)) schedule();
    else if (!floating && editorFocused(document.getElementById(EDITOR_ID))) {
      // The editor may have been restored by a render after the keyboard opened.
      const fullHeight = Math.max(baselineHeight, window.innerHeight, document.documentElement.clientHeight);
      if (viewport.scale <= 1.05 && fullHeight - viewport.height > KEYBOARD_THRESHOLD) schedule();
    }
  });
  observer.observe(root, { childList: true, subtree: true });
}
