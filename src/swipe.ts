import type { TabId } from "./types";

const TABS: TabId[] = ["today", "workouts", "schedule", "money", "settings"];

export interface SwipeHost {
  currentTab: () => TabId;
  setTab: (tab: TabId) => void;
  haptics: () => boolean;
  haptic: () => void;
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

function visibleNav(root: HTMLElement): HTMLElement | null {
  const rail = root.querySelector<HTMLElement>(".rail");
  const bar = root.querySelector<HTMLElement>(".tabbar");
  if (rail && getComputedStyle(rail).display !== "none") return rail;
  if (bar && getComputedStyle(bar).display !== "none") return bar;
  return null;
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
    capsule.style.left = "5px";
    capsule.style.top = `${center - navBox.top - 24}px`;
  } else {
    capsule.style.width = "62px";
    capsule.style.height = "48px";
    capsule.style.top = "4px";
    capsule.style.left = `${center - navBox.left - 31}px`;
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
  if (target.closest(".seg, .search, input, textarea, select, .sets, .chk-hit, .rail, .tabbar, .sheet, .daychips")) return true;
  const scroller = target.closest<HTMLElement>("[data-hscroll]");
  if (scroller && scroller.scrollWidth > scroller.clientWidth + 2) return true;
  return false;
}

export function bindSwipe(root: HTMLElement, host: SwipeHost): void {
  const nav = visibleNav(root);
  if (nav) bindNavSwipe(root, nav, host);
  bindContentSwipe(root, host);
}

function bindNavSwipe(root: HTMLElement, nav: HTMLElement, host: SwipeHost): void {
  const vertical = nav.classList.contains("rail");
  let dragging = false;
  let moved = false;
  let start = 0;
  let pointerId: number | null = null;

  const capsule = (): HTMLElement => {
    let node = nav.querySelector<HTMLElement>(".nav-capsule");
    if (!node) {
      node = document.createElement("div");
      node.className = "nav-capsule";
      nav.prepend(node);
    }
    return node;
  };

  const snapTo = (tab: TabId, animate: boolean): void => {
    const buttons = tabButtons(nav);
    const button = buttons.find((item) => item.dataset.tab === tab);
    const lens = capsule();
    if (!button) return;
    lens.hidden = false;
    lens.classList.toggle("snap", animate && !reducedMotion());
    placeCapsule(nav, lens, tabCenter(button, vertical));
    buttons.forEach((item) => item.classList.toggle("on", item.dataset.tab === tab));
  };

  snapTo(host.currentTab(), false);

  nav.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    pointerId = event.pointerId;
    dragging = true;
    moved = false;
    start = vertical ? event.clientY : event.clientX;
    nav.setPointerCapture(event.pointerId);
  });

  nav.addEventListener("pointermove", (event) => {
    if (!dragging || event.pointerId !== pointerId) return;
    const point = vertical ? event.clientY : event.clientX;
    if (Math.abs(point - start) < 6) return;
    moved = true;
    const lens = capsule();
    lens.hidden = false;
    lens.classList.remove("snap");
    placeCapsule(nav, lens, point);
    const buttons = tabButtons(nav);
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    buttons.forEach((button, index) => {
      const dist = Math.abs(tabCenter(button, vertical) - point);
      if (dist < bestDist) {
        bestDist = dist;
        best = index;
      }
    });
    showHint(root, nav, best);
    buttons.forEach((item, index) => item.classList.toggle("preview", index === best));
  });

  const finish = (event: PointerEvent): void => {
    if (!dragging || event.pointerId !== pointerId) return;
    dragging = false;
    pointerId = null;
    hideHint(root);
    tabButtons(nav).forEach((item) => item.classList.remove("preview"));
    if (!moved) {
      snapTo(host.currentTab(), false);
      return;
    }
    const point = vertical ? event.clientY : event.clientX;
    const buttons = tabButtons(nav);
    let best = 0;
    let bestDist = Number.POSITIVE_INFINITY;
    buttons.forEach((button, index) => {
      const dist = Math.abs(tabCenter(button, vertical) - point);
      if (dist < bestDist) {
        bestDist = dist;
        best = index;
      }
    });
    const next = nearestTab(best);
    snapTo(next, true);
    if (next !== host.currentTab()) {
      if (host.haptics()) host.haptic();
      host.setTab(next);
    }
  };

  nav.addEventListener("pointerup", finish);
  nav.addEventListener("pointercancel", finish);
}

function bindContentSwipe(root: HTMLElement, host: SwipeHost): void {
  const area = root.querySelector<HTMLElement>(".content, .screen");
  if (!area) return;
  let startX = 0;
  let startY = 0;
  let tracking = false;
  let decided = false;
  let horizontal = false;
  let pointerId: number | null = null;
  let lastX = 0;
  let lastT = 0;
  let velocity = 0;

  area.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return;
    if (event.clientX < 20 || event.clientX > window.innerWidth - 20) return;
    if (blockedSwipeTarget(event.target)) return;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    lastX = event.clientX;
    lastT = event.timeStamp;
    tracking = true;
    decided = false;
    horizontal = false;
    velocity = 0;
  });

  area.addEventListener("pointermove", (event) => {
    if (!tracking || event.pointerId !== pointerId) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (!decided) {
      if (Math.hypot(dx, dy) < 12) return;
      decided = true;
      horizontal = Math.abs(dx) >= Math.abs(dy) * 1.5;
      if (!horizontal) {
        tracking = false;
        return;
      }
    }
    if (!horizontal) return;
    const dt = Math.max(1, event.timeStamp - lastT);
    velocity = (event.clientX - lastX) / dt;
    lastX = event.clientX;
    lastT = event.timeStamp;
    if (!reducedMotion()) {
      area.style.transform = `translateX(${dx * 0.18}px)`;
    }
  });

  const end = (event: PointerEvent): void => {
    if (!tracking || event.pointerId !== pointerId) return;
    tracking = false;
    pointerId = null;
    area.style.transform = "";
    if (!horizontal) return;
    const dx = event.clientX - startX;
    const commit = Math.abs(dx) >= 56 || Math.abs(velocity) > 0.55;
    if (!commit) return;
    const index = tabIndex(host.currentTab());
    const next = dx < 0 ? TABS[index + 1] : TABS[index - 1];
    if (!next) return;
    if (host.haptics()) host.haptic();
    host.setTab(next);
  };

  area.addEventListener("pointerup", end);
  area.addEventListener("pointercancel", end);
}
