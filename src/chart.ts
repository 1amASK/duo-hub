import { escapeHtml, formatAccountBalance, formatMoneyExact } from "./format";
import { formatReadableDate, historyWindow, historyX, monthTicks } from "./money";
import type { BudgetLine, NetWorthPoint } from "./types";

const DONUT_COLORS = ["#0055c9", "#146c2e", "#944900", "#c01e14", "#6b3fa0", "#0b7285"];

function yFor(value: number, min: number, span: number): number {
  return 134 - ((value - min) / span) * 112;
}

function buildSegments(points: NetWorthPoint[], start: string, end: string, min: number, span: number): { estimated: boolean; d: string }[] {
  if (points.length < 2) return [];
  const segs: { estimated: boolean; d: string }[] = [];
  for (let i = 1; i < points.length; i++) {
    const p0 = points[i - 1];
    const p1 = points[i];
    const est = p0.estimated === true || p1.estimated === true;
    const x0 = (historyX(p0.date, start, end) / 100) * 320;
    const y0 = yFor(p0.value, min, span);
    const x1 = (historyX(p1.date, start, end) / 100) * 320;
    const y1 = yFor(p1.value, min, span);
    const prev = segs[segs.length - 1];
    if (prev && prev.estimated === est) {
      prev.d += ` L ${x1.toFixed(1)} ${y1.toFixed(1)}`;
    } else {
      segs.push({ estimated: est, d: `M ${x0.toFixed(1)} ${y0.toFixed(1)} L ${x1.toFixed(1)} ${y1.toFixed(1)}` });
    }
  }
  return segs;
}

export function netWorthChartHtml(
  history: NetWorthPoint[],
  fallbackEnd: string,
  rangeDays: 30 | 90,
  animate: boolean,
): string {
  const win = historyWindow(history, fallbackEnd, rangeDays);
  if (!win || win.points.length < 2) return "";
  const pts = win.points;
  const values = pts.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;

  const coords = pts.map((p) => {
    const x = (historyX(p.date, win.start, win.end) / 100) * 320;
    const y = yFor(p.value, min, span);
    return { x, y, point: p };
  });

  const first = coords[0];
  const last = coords[coords.length - 1];
  const areaPath =
    `M ${first.x.toFixed(1)} 146 ` +
    coords.map((c) => `L ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(" ") +
    ` L ${last.x.toFixed(1)} 146 Z`;

  const segs = buildSegments(pts, win.start, win.end, min, span);
  const hasEstimated = pts.some((p) => p.estimated === true);
  const hasActual = pts.some((p) => p.estimated !== true);

  const ticks = monthTicks(win.start, win.end)
    .map((tick) => `<span>${escapeHtml(tick.label)}</span>`)
    .join("");

  const rangeButtons = ([30, 90] as const)
    .map(
      (d) =>
        `<button type="button" class="${rangeDays === d ? "on" : ""}" data-action="nw-range" data-days="${d}" aria-pressed="${rangeDays === d}">${d}d</button>`,
    )
    .join("");

  return `<div class="nw-top">
      <div class="small">${escapeHtml(formatReadableDate(win.start))} – ${escapeHtml(formatReadableDate(win.end))}</div>
      <div class="range" role="group" aria-label="Chart range">${rangeButtons}</div>
    </div>
    <div class="nwchart" data-nw-chart data-nw-days="${rangeDays}">
      <div class="scrub-tip" data-scrub-tip hidden></div>
      <svg class="chart" viewBox="0 0 320 150" preserveAspectRatio="none" role="img" aria-label="Net worth chart over the last ${rangeDays} days">
        <defs>
          <linearGradient id="nwGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="var(--tint)" stop-opacity="0.24" />
            <stop offset="100%" stop-color="var(--tint)" stop-opacity="0.01" />
          </linearGradient>
        </defs>
        <path d="${areaPath}" fill="url(#nwGrad)" />
        ${segs
          .map(
            (seg) =>
              `<path d="${seg.d}" fill="none" stroke="var(--tint)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"${seg.estimated ? ' stroke-dasharray="5 4" opacity="0.82"' : ""}${animate && !seg.estimated ? ' class="nw-animate"' : ""} />`,
          )
          .join("")}
        <line data-scrub-line x1="0" y1="8" x2="0" y2="146" stroke="var(--label2)" stroke-width="1" stroke-dasharray="3 3" visibility="hidden" />
        <circle data-scrub-dot cx="0" cy="0" r="4.5" fill="var(--tint)" stroke="var(--bg)" stroke-width="2" visibility="hidden" />
      </svg>
      <div class="chart-ticks spark-ticks">${ticks}</div>
      ${hasEstimated || hasActual ? `<div class="legend" aria-label="Chart legend">
        ${hasActual ? `<span><i></i>Actual</span>` : ""}
        ${hasEstimated ? `<span><i class="dash"></i>Estimated</span>` : ""}
      </div>` : ""}
    </div>`;
}

export function bindChartScrub(
  root: HTMLElement,
  history: NetWorthPoint[],
  fallbackEnd: string,
  rangeDays: 30 | 90,
): void {
  const wrap = root.querySelector<HTMLElement>("[data-nw-chart]");
  if (!wrap) return;
  const win = historyWindow(history, fallbackEnd, rangeDays);
  if (!win || win.points.length < 2) return;
  const pts = win.points;
  const values = pts.map((p) => p.value);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const tip = wrap.querySelector<HTMLElement>("[data-scrub-tip]");
  const line = wrap.querySelector<SVGLineElement>("[data-scrub-line]");
  const dot = wrap.querySelector<SVGCircleElement>("[data-scrub-dot]");
  const svg = wrap.querySelector<SVGSVGElement>("svg.chart");
  if (!tip || !line || !dot || !svg) return;

  const coords = pts.map((p) => ({
    x: (historyX(p.date, win.start, win.end) / 100) * 320,
    y: yFor(p.value, min, span),
    p,
  }));

  const showAt = (clientX: number): void => {
    const box = svg.getBoundingClientRect();
    if (box.width <= 0) return;
    const rel = Math.max(0, Math.min(1, (clientX - box.left) / box.width));
    const targetX = rel * 320;
    let best = coords[0];
    let bestDist = Infinity;
    for (const c of coords) {
      const d = Math.abs(c.x - targetX);
      if (d < bestDist) {
        bestDist = d;
        best = c;
      }
    }
    line.setAttribute("x1", best.x.toFixed(1));
    line.setAttribute("x2", best.x.toFixed(1));
    line.setAttribute("visibility", "visible");
    dot.setAttribute("cx", best.x.toFixed(1));
    dot.setAttribute("cy", best.y.toFixed(1));
    dot.setAttribute("visibility", "visible");

    const pct = Math.max(18, Math.min(82, (best.x / 320) * 100));
    tip.style.left = `${pct.toFixed(1)}%`;
    const kindClass = best.p.estimated ? "est" : "act";
    const kindLabel = best.p.estimated ? "Estimated" : "Actual";
    tip.innerHTML = `<span>${escapeHtml(formatReadableDate(best.p.date, true))}</span><b>${escapeHtml(formatAccountBalance(best.p.value))}</b><span class="${kindClass}">${kindLabel}</span>`;
    tip.hidden = false;
  };

  const hide = (): void => {
    tip.hidden = true;
    line.setAttribute("visibility", "hidden");
    dot.setAttribute("visibility", "hidden");
  };

  let scrubbing = false;
  svg.addEventListener("pointerdown", (e) => {
    scrubbing = true;
    svg.setPointerCapture(e.pointerId);
    showAt(e.clientX);
  });
  svg.addEventListener("pointermove", (e) => {
    if (scrubbing || e.pointerType === "mouse") showAt(e.clientX);
  });
  svg.addEventListener("pointerup", () => {
    scrubbing = false;
  });
  svg.addEventListener("pointercancel", () => {
    scrubbing = false;
    hide();
  });
  svg.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "mouse" && !scrubbing) hide();
  });
}

export function budgetDonutHtml(lines: BudgetLine[]): string {
  const positive = lines.filter((l) => l.spent > 0).sort((a, b) => b.spent - a.spent);
  const total = positive.reduce((s, l) => s + l.spent, 0);
  if (positive.length === 0 || total <= 0) return "";
  const r = 34;
  const circ = 2 * Math.PI * r;
  let offset = 0;
  const slices = positive.slice(0, 6).map((line, i) => {
    const frac = line.spent / total;
    const len = frac * circ;
    const color = DONUT_COLORS[i % DONUT_COLORS.length];
    const el = `<circle cx="44" cy="44" r="${r}" fill="none" stroke="${color}" stroke-width="12" stroke-dasharray="${len.toFixed(2)} ${(circ - len).toFixed(2)}" stroke-dashoffset="${(-offset).toFixed(2)}" transform="rotate(-90 44 44)" />`;
    offset += len;
    return { el, color, line };
  });
  const legend = slices
    .map(
      (s) =>
        `<div><i style="background:${s.color}"></i><span>${escapeHtml(s.line.name)}</span><b>${escapeHtml(formatMoneyExact(s.line.spent))}</b></div>`,
    )
    .join("");
  return `<div class="card"><div class="donut-row">
      <svg width="88" height="88" viewBox="0 0 88 88" role="img" aria-label="Spending breakdown by category">
        <circle cx="44" cy="44" r="${r}" fill="none" stroke="var(--track)" stroke-width="12" />
        ${slices.map((s) => s.el).join("")}
      </svg>
      <div class="lg">${legend}</div>
    </div></div>`;
}
