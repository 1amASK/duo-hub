import type { TabId } from "./types";
import { installSheetDismiss, isSheetDragging, restoreSheetDragPosition } from "./sheet-dismiss";

const TABS: TabId[] = ["today", "workouts", "schedule", "reminders", "money", "settings"];

export interface SwipeHost {
  currentTab: () => TabId;
  setTab: (tab: TabId) => void;
  selectTab?: (tab: TabId) => void;
  closeSheet?: () => void;
  haptics: () => boolean;
  haptic: () => void;
}

let activeDragging = false;

export function isSwipeDragging(): boolean {
  return activeDragging || isSheetDragging();
}

function reducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function tabIndex(tab: TabId): number {
  return TABS.indexOf(tab);
}

function nearestTab(index: number): TabId {
  const clamped = Math.max(0, Math.min(TABS.length - 1, Math.round(index)));
  return TABS[clamped] ?? "today";
}

function tabButtons(nav: HTMLElement): HTMLElement[] {
  return [...nav.querySelectorAll<HTMLElement>(".tab")];
}

function placeCapsule(nav: HTMLElement, capsule: HTMLElement, center: number): void {
  const vertical = nav.classList.contains("rail");
  const navBox = nav.getBoundingClientRect();
  if (vertical) {
    capsule.style.width = "60px";
    capsule.style.height = "48px";
    const y = Math.round(center - navBox.top - 24);
    capsule.style.transform = `translate3d(5px, ${y}px, 0)`;
  } else {
    capsule.style.width = "62px";
    capsule.style.height = "48px";
    const x = Math.round(center - navBox.left - 31);
    capsule.style.transform = `translate3d(${x}px, 4px, 0)`;
  }
}

function tabCenter(button: HTMLElement, vertical: boolean): number {
  const box = button.getBoundingClientRect();
  return vertical ? box.top + box.height / 2 : box.left + box.width / 2;
}

function showHint(root: HTMLElement, nav: HTMLElement, active: number): void {
  let hint = root.querySelector<HTMLElement>(".swipe-hint");
  if (!hint) {
    hint = document.createElement("div");
    hint.className = "swipe-hint";
    hint.setAttribute("aria-hidden", "true");
    root.querySelector(".app")?.appendChild(hint);
  }
  hint.innerHTML = TABS.map((_, index) => `<i class="${index === active ? "on" : ""}"></i>`).join("");
  const navBox = nav.getBoundingClientRect();
  const appBox = root.querySelector(".app")?.getBoundingClientRect();
  if (!appBox) return;
  if (nav.classList.contains("rail")) {
    hint.style.right = `${appBox.right - navBox.left + 8}px`;
    hint.style.top = `${navBox.top + navBox.height / 2 - appBox.top}px`;
    hint.style.bottom = "auto";
    hint.style.left = "auto";
    hint.classList.add("vertical");
  } else {
    hint.style.left = "50%";
    hint.style.bottom = `${appBox.bottom - navBox.top + 8}px`;
    hint.style.top = "auto";
    hint.style.right = "auto";
    hint.classList.remove("vertical");
  }
  hint.hidden = false;
}

function hideHint(root: HTMLElement): void {
  const hint = root.querySelector<HTMLElement>(".swipe-hint");
  if (hint) hint.hidden = true;
}

function blockedSwipeTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  if (target.closest(".seg, .search, input, textarea, select, .sets, .chk-hit, .rail, .tabbar, .sheet, .daychips, .nwchart, .chips-row")) return true;
  const scroller = target.closest<HTMLElement>("[data-hscroll]");
  if (scroller && scroller.scrollWidth > scroller.clientWidth + 2) return true;
  return false;
}

export function bindSwipe(root: HTMLElement, host: SwipeHost): void {
  root.querySelectorAll<HTMLElement>(".rail, .tabbar").forEach((nav) => bindNavSwipe(root, nav, host));
  bindContentSwipe(root, host);
  installSheetDismiss(() => { if (host.haptics()) host.haptic(); });
  restoreSheetDragPosition();
}

let switcherClickUntil = 0;
document.addEventListener("click", (event) => {
  if (!switcherClickUntil) return;
  const active = performance.now() <= switcherClickUntil;
  switcherClickUntil = 0;
  if (active && event.detail !== 0 && event.target instanceof Element && event.target.closest(".rail, .tabbar")) {
    event.preventDefault();
    event.stopPropagation();
  }
}, true);
document.addEventListener("pointerdown", () => { switcherClickUntil = 0; }, true);

function markSwitcherClickHandled(): void {
  switcherClickUntil = performance.now() + 500;
}

function bindNavSwipe(root: HTMLElement, nav: HTMLElement, host: SwipeHost): void {
  const vertical = nav.classList.contains("rail");
  let dragging = false;
  let moved = false;
  let start = 0;
  let pointerId: number | null = null;
  let lastIndex = tabIndex(host.currentTab());
  let suppressClick = false;

  const capsule = (): HTMLElement => {
    let node = nav.querySelector<HTMLElement>(".nav-capsule");
    if (!node) {
      node = document.createElement("div");
      node.className = "nav-capsule";
      node.setAttribute("aria-hidden", "true");
      nav.prepend(node);
    }
    return node;
  };

  const activeBtn = tabButtons(nav)[lastIndex];
  if (activeBtn) {
    const cap = capsule();
    cap.style.opacity = "0";
    placeCapsule(nav, cap, tabCenter(activeBtn, vertical));
  }

  const indexUnder = (coord: number): number => {
    const buttons = tabButtons(nav);
    let closest = 0;
    let best = Infinity;
    buttons.forEach((button, index) => {
      const dist = Math.abs(tabCenter(button, vertical) - coord);
      if (dist < best) {
        best = dist;
        closest = index;
      }
    });
    return closest;
  };

  const follow = (coord: number): void => {
    const buttons = tabButtons(nav);
    if (buttons.length === 0) return;
    const centers = buttons.map((button) => tabCenter(button, vertical));
    const min = Math.min(...centers);
    const max = Math.max(...centers);
    const clamped = Math.max(min, Math.min(max, coord));
    const cap = capsule();
    cap.style.opacity = "1";
    cap.classList.remove("snap");
    placeCapsule(nav, cap, clamped);
    const closest = indexUnder(coord);
    buttons.forEach((button, index) => button.classList.toggle("preview", index === closest));
    if (closest !== lastIndex) {
      lastIndex = closest;
      if (host.haptics()) host.haptic();
    }
    showHint(root, nav, closest);
  };

  const begin = (event: PointerEvent): void => {
    if (event.button !== 0) return;
    event.stopPropagation();
    suppressClick = false;
    dragging = true;
    moved = false;
    pointerId = event.pointerId;
    start = vertical ? event.clientY : event.clientX;
    lastIndex = tabIndex(host.currentTab());
    try {
      nav.setPointerCapture(event.pointerId);
    } catch {
      // Capture can fail if the pointer is already gone.
    }
    nav.classList.add("dragging");
    activeDragging = true;
    follow(start);
  };

  nav.addEventListener("pointerdown", begin);

  // Stop iOS from treating a held press as text selection. Do not preventDefault on
  // pointerdown, because that can cancel the click that quick taps rely on.
  nav.addEventListener("touchstart", (event) => {
    event.stopPropagation();
  }, { passive: false });
  nav.addEventListener("selectstart", (event) => event.preventDefault());
  nav.addEventListener("contextmenu", (event) => event.preventDefault());

  nav.addEventListener("pointermove", (event) => {
    if (!dragging || event.pointerId !== pointerId) return;
    event.stopPropagation();
    const coord = vertical ? event.clientY : event.clientX;
    if (Math.abs(coord - start) >= 4) moved = true;
    follow(coord);
  });

  const resetNav = (): void => {
    dragging = false;
    moved = false;
    activeDragging = false;
    pointerId = null;
    nav.classList.remove("dragging");
    tabButtons(nav).forEach((button) => button.classList.remove("preview"));
    const cap = nav.querySelector<HTMLElement>(".nav-capsule");
    if (cap) cap.style.opacity = "0";
    hideHint(root);
  };

  nav.addEventListener("pointerup", (event) => {
    if (!dragging || event.pointerId !== pointerId) return;
    event.stopPropagation();
    const coord = vertical ? event.clientY : event.clientX;
    const wasMoved = moved || Math.abs(coord - start) >= 4;
    const targetTab = nearestTab(indexUnder(coord));
    resetNav();
    // Pointer capture retargets the click to the nav, so a tap is handled here.
    // The following click must not restart the smooth scroll.
    if (host.selectTab) {
      markSwitcherClickHandled();
      host.selectTab(targetTab);
    } else {
      if (wasMoved) suppressClick = true;
      if (targetTab !== host.currentTab()) host.setTab(targetTab);
    }
  });

  nav.addEventListener("pointercancel", (event) => {
    if (!dragging || event.pointerId !== pointerId) return;
    resetNav();
  });

  nav.addEventListener("click", (event) => {
    if (!suppressClick) return;
    event.preventDefault();
    event.stopPropagation();
    suppressClick = false;
  }, true);
}

function bindContentSwipe(root: HTMLElement, host: SwipeHost): void {
  const surface = root.querySelector<HTMLElement>(".content, .wide");
  if (!surface) return;
  let tracking = false;
  let locked: "none" | "x" | "y" = "none";
  let pointerId: number | null = null;
  let startX = 0;
  let startY = 0;
  let lastX = 0;
  let lastTime = 0;
  let velocity = 0;
  let preview: HTMLElement | null = null;

  const ensurePreview = (dir: number): HTMLElement | null => {
    const idx = tabIndex(host.currentTab());
    const nextIdx = idx + (dir < 0 ? 1 : -1);
    if (nextIdx < 0 || nextIdx >= TABS.length) return null;
    const nextTab = TABS[nextIdx];
    const app = root.querySelector<HTMLElement>(".app");
    if (!app) return null;
    if (!preview) {
      preview = document.createElement("div");
      preview.className = "swipe-peek";
      preview.setAttribute("aria-hidden", "true");
      app.appendChild(preview);
    }
    const label = nextTab.charAt(0).toUpperCase() + nextTab.slice(1);
    preview.dataset.side = dir < 0 ? "right" : "left";
    preview.textContent = label;
    return preview;
  };

  const cleanup = (animateBack: boolean): void => {
    tracking = false;
    locked = "none";
    pointerId = null;
    activeDragging = false;
    surface.classList.remove("swiping");
    if (animateBack && !reducedMotion()) {
      surface.style.transition = "transform 220ms cubic-bezier(.22, 1, .36, 1)";
      surface.style.transform = "translate3d(0, 0, 0)";
      const clear = (): void => {
        surface.style.transition = "";
        surface.style.transform = "";
      };
      surface.addEventListener("transitionend", clear, { once: true });
      window.setTimeout(clear, 260);
    } else {
      surface.style.transition = "";
      surface.style.transform = "";
    }
    if (preview) {
      preview.remove();
      preview = null;
    }
  };

  surface.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (blockedSwipeTarget(event.target)) return;
    tracking = true;
    locked = "none";
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    lastX = startX;
    lastTime = performance.now();
    velocity = 0;
  });

  surface.addEventListener("pointermove", (event) => {
    if (!tracking || event.pointerId !== pointerId) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (locked === "none") {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      if (Math.abs(dy) > Math.abs(dx) * 1.1) {
        locked = "y";
        tracking = false;
        return;
      }
      locked = "x";
      activeDragging = true;
      surface.classList.add("swiping");
      surface.style.transition = "none";
    }
    if (locked !== "x") return;

    const now = performance.now();
    const dt = Math.max(now - lastTime, 1);
    velocity = (event.clientX - lastX) / dt;
    lastX = event.clientX;
    lastTime = now;

    const idx = tabIndex(host.currentTab());
    const atStartEdge = idx === 0 && dx > 0;
    const atEndEdge = idx === TABS.length - 1 && dx < 0;
    const offset = atStartEdge || atEndEdge ? dx * 0.28 : dx;

    if (!reducedMotion()) {
      surface.style.transform = `translate3d(${offset}px, 0, 0)`;
      const peek = ensurePreview(dx);
      if (peek) {
        const w = surface.clientWidth || window.innerWidth;
        const peekX = dx < 0 ? w + offset : -w + offset;
        peek.style.transform = `translate3d(${peekX}px, 0, 0)`;
        peek.style.opacity = String(Math.min(1, Math.abs(offset) / (w * 0.35)));
      } else if (preview) {
        preview.style.opacity = "0";
      }
    }
  });

  surface.addEventListener("pointerup", (event) => {
    if (!tracking || event.pointerId !== pointerId) return;
    const wasX = locked === "x";
    const dx = event.clientX - startX;
    const width = surface.clientWidth || window.innerWidth;
    const idx = tabIndex(host.currentTab());
    const fastSwipe = Math.abs(velocity) > 0.45 && Math.abs(dx) > 28;
    const farSwipe = Math.abs(dx) > width * 0.25;

    let nextIdx = idx;
    if (wasX && (farSwipe || fastSwipe)) {
      if (dx < 0 && idx < TABS.length - 1) nextIdx = idx + 1;
      else if (dx > 0 && idx > 0) nextIdx = idx - 1;
    }

    if (nextIdx !== idx) {
      cleanup(false);
      if (host.haptics()) host.haptic();
      host.setTab(TABS[nextIdx]);
      if (reducedMotion()) {
        const nextSurface = root.querySelector<HTMLElement>(".content, .wide");
        nextSurface?.classList.add("fade-in");
      }
    } else {
      cleanup(true);
    }
  });

  // Pointercancel MUST NEVER switch tabs.
  surface.addEventListener("pointercancel", (event) => {
    if (!tracking || event.pointerId !== pointerId) return;
    cleanup(true);
  });
}
