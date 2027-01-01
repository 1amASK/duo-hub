import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const sample = JSON.parse(readFileSync(new URL("../sample-snapshot.json", import.meta.url), "utf8"));

type Item = Record<string, any>;

test.use({ serviceWorkers: "block" });

async function setup(page: Page, hash = "#/reminders", online = false) {
  await page.addInitScript(() => {
    localStorage.setItem("duo-hub-theme", "light");
    localStorage.setItem("duo-hub-settings", JSON.stringify({
      theme: "light", haptics: false, textSize: "default", defaultTab: "automatic", highContrast: false,
    }));
  });
  await page.clock.install({ time: new Date("2027-03-18T13:10:00.000Z") });
  const db = {
    online,
    created: new Map<string, Item>(),
    queue: [] as Item[],
    snapshot: structuredClone(sample) as Item,
  };
  await page.route("**/snapshot.json", (route) => route.fulfill({ json: db.snapshot }));
  await page.route("**/api/**", async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    if (!db.online) return route.fulfill({ status: 503, json: { ok: false, error: "d1_not_bound" } });
    if (path === "/api/state") {
      return route.fulfill({ json: {
        ok: true, serverTime: "2027-03-18T13:10:00.000Z", notes: [], manualItems: [], overrides: [],
        reminderChecks: [], createdReminders: [...db.created.values()],
      } });
    }
    const match = path.match(/^\/api\/reminders\/created\/(.+)$/);
    if (match) {
      const id = match[1];
      const body = req.postDataJSON() as Item;
      for (const q of db.queue) if (q.targetId === id && q.state === "pending") q.state = "cancelled";
      const deleted = req.method() === "DELETE";
      const previous = db.created.get(id);
      const queueId = "queue-" + body.mutationId;
      const item: Item = {
        ...(previous ?? {}), ...body, clientId: id, deletedAt: deleted ? "2027-03-18T13:10:00.000Z" : null,
        appleId: null, createdAt: previous?.createdAt ?? "2027-03-18T13:10:00.000Z",
        updatedAt: "2027-03-18T13:10:00.000Z", queueId: deleted ? previous?.queueId ?? null : queueId,
        queueCreatedAt: "2027-03-18T13:10:00.000Z", status: deleted ? "cancelled" : "pending",
      };
      db.created.set(id, item);
      if (!deleted) db.queue.push({
        id: queueId, kind: "reminder_create", targetId: id, state: "pending",
        payload: { title: body.title, list: body.list, due: body.due, allDay: body.allDay, notes: body.notes, clientId: id },
      });
      return route.fulfill({ json: { ok: true, reminder: item } });
    }
    return route.fulfill({ json: { ok: true } });
  });
  await page.goto("/" + hash);
  await expect(page.locator("h1").first()).toBeVisible();
  return db;
}

test("add, edit, and remove a pending reminder", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 850 });
  const db = await setup(page, "#/reminders", true);
  const plus = page.locator(".rem-card").getByRole("button", { name: "Add Reminder" });
  await expect(plus).toBeVisible();
  await page.waitForLoadState("networkidle");
  await expect.poll(async () => (await plus.boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(44);
  await expect.poll(async () => (await plus.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await plus.click();

  const form = page.getByRole("dialog", { name: "Add Reminder" });
  await expect(form).toBeVisible();
  await expect(form.locator("select, input[type=date]")).toHaveCount(0);
  expect(await form.evaluate((el) => {
    const button = el.querySelector<HTMLElement>('button[type="submit"]')!;
    const r = button.getBoundingClientRect();
    const hit = document.elementFromPoint(r.right - 12, r.top + r.height / 2);
    return hit === button || button.contains(hit);
  })).toBe(true);
  expect(await form.locator("textarea").evaluate((el) => {
    const s = getComputedStyle(el);
    return s.fontFamily === getComputedStyle(document.body).fontFamily;
  })).toBe(true);
  await expect(form.locator("input[name], textarea[name]")).toHaveCount(3);
  await form.getByRole("button", { name: "Add Reminder" }).click();
  await expect(form).toBeVisible();

  await form.locator('[name="title"]').fill("Return library book");
  await form.locator('[name="notes"]').fill("Bring the paperback");
  await form.getByRole("button", { name: "Add Reminder" }).click();
  const row = page.locator(".rem-created-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Return library book");
  await expect(row).toContainText("Adding to Apple Reminders");
  await expect.poll(() => db.queue.length).toBe(1);
  expect(db.queue[0].payload).toMatchObject({
    title: "Return library book", list: "Reminders", due: "2027-03-18", allDay: true, notes: "Bring the paperback",
  });

  await row.getByRole("button", { name: "Edit Return library book" }).click();
  const edit = page.getByRole("dialog", { name: "Edit Reminder" });
  await edit.locator('[name="title"]').fill("Return two library books");
  await edit.locator('[name="time"]').fill("16:30");
  await edit.getByRole("button", { name: "Save Changes" }).click();
  await expect(row).toContainText("Return two library books");
  await expect(row).toContainText("4:30 PM");
  await expect.poll(() => db.queue.length).toBe(2);
  expect(db.queue[0].state).toBe("cancelled");
  expect(db.queue[1].payload).toMatchObject({ due: "2027-03-18T16:30:00-07:00", allDay: false });

  await page.reload();
  await expect(page.locator(".rem-created-row")).toContainText("Return two library books");
  await page.locator(".rem-created-row").getByRole("button", { name: "Remove Return two library books" }).click();
  await expect(page.locator(".rem-created-row")).toHaveCount(0);
  await expect.poll(() => db.queue.filter((q) => q.state === "pending").length).toBe(0);
});

test("offline reminder persists and deduplicates when Apple snapshot arrives", async ({ page }) => {
  await page.setViewportSize({ width: 951, height: 669 });
  const db = await setup(page, "#/reminders", false);
  await page.locator('[data-action="created-open"]').click();
  const form = page.getByRole("dialog", { name: "Add Reminder" });
  await form.locator('[name="title"]').fill("Offline reminder");
  await form.getByRole("button", { name: "Add Reminder" }).click();
  await expect(page.locator(".rem-created-row")).toContainText("Offline reminder");
  await page.reload();
  await expect(page.locator(".rem-created-row")).toContainText("Offline reminder");

  db.online = true;
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await expect.poll(() => db.queue.length).toBe(1);

  db.snapshot.reminders.items.push({
    id: "apple-created", title: "Offline reminder", list: "Reminders", due: "2027-03-18",
    allDay: true, completed: false, createdAt: "2027-03-18T13:12:00.000Z",
  });
  await page.reload();
  await expect(page.locator('[data-reminder-row="apple-created"]')).toHaveCount(1);
  await expect(page.locator(".rem-created-row")).toHaveCount(0);
  await expect(page.locator(".rem-card").getByText("Offline reminder", { exact: true })).toHaveCount(1);
});

test("empty Today reminders show the same message on Reminders and Today", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 850 });
  const db = await setup(page);
  db.snapshot.reminders.items = [
    { id: "future", title: "Future reminder", list: "Life", due: "2027-03-20" },
    { id: "shop", title: "Buy milk", list: "Shopping", due: null },
    { id: "done", title: "Finished", list: "Work", due: "2027-03-18", completed: true },
  ];
  await page.reload();
  await expect(page.locator(".rem-card")).toContainText("No reminders due today or overdue.");
  await expect(page.locator(".rem-card .rem-row")).toHaveCount(0);
  await expect(page.locator(".rem-card")).not.toContainText("Shopping");
  await expect(page.locator(".rem-card")).not.toContainText("Upcoming");

  await page.goto("/#/today");
  await expect(page.locator('[data-card="reminders"]')).toContainText("No reminders due today or overdue.");
  await expect(page.locator('[data-card="reminders"]')).not.toContainText("Future reminder");
});

for (const layout of [
  { name: "folded", width: 466, height: 850 },
  { name: "unfolded", width: 951, height: 669 },
]) {
  test("Reminders sections collapse and persist in " + layout.name + " layout", async ({ page }) => {
    await page.setViewportSize({ width: layout.width, height: layout.height });
    await setup(page);
    const sections = ["today", "agenda", "notes", "previous"];
    for (const id of sections) {
      const section = page.locator('[data-rem-section="' + id + '"]');
      const toggle = section.getByRole("button").filter({ has: page.locator(".rem-section-label") });
      await expect(toggle).toHaveAttribute("aria-expanded", "true");
      await expect.poll(async () => (await toggle.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
      await toggle.click();
      await expect(toggle).toHaveAttribute("aria-expanded", "false");
      await expect(section.locator(".rem-section-summary")).toBeVisible();
      await expect(section.locator(".rem-collapse")).toBeHidden();
    }
    await expect(page.locator('[data-rem-section="today"] .rem-section-summary')).toHaveText("3 due");
    await expect(page.locator('[data-rem-section="agenda"] .rem-section-summary')).toHaveText("Tasks done: 2 of 4");

    await page.reload();
    for (const id of sections) {
      await expect(page.locator('[data-rem-section="' + id + '"] .rem-section-toggle')).toHaveAttribute("aria-expanded", "false");
    }
    // Plus remains an independent action.
    await page.locator('[data-action="created-open"]').click();
    await expect(page.getByRole("dialog", { name: "Add Reminder" })).toBeVisible();
    await page.getByRole("dialog", { name: "Add Reminder" }).getByRole("button", { name: "Cancel" }).click();

    const today = page.locator('[data-rem-section="today"] .rem-section-toggle');
    const duration = await page.locator("#rem-section-today").evaluate((e) => getComputedStyle(e).transitionDuration);
    expect(duration).toContain("0.24s");
    await page.emulateMedia({ reducedMotion: "reduce" });
    await today.click();
    await expect(today).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#rem-section-today")).toBeVisible();
    const reduced = await page.locator("#rem-section-today").evaluate((e) => getComputedStyle(e).transitionDuration);
    expect(reduced.split(",").every((d) => parseFloat(d) === 0)).toBe(true);
  });
}

test("Today glance is a short bulleted list styled like Money analysis", async ({ page }) => {
  await page.setViewportSize({ width: 466, height: 850 });
  await setup(page, "#/today");
  const bullets = page.locator(".glance-card .glance-list > li");
  expect(await bullets.count()).toBeGreaterThanOrEqual(3);
  expect(await bullets.count()).toBeLessThanOrEqual(6);
  await expect(page.locator(".glance-card .kicker")).toHaveText("Today At A Glance");

  const style = async (selector: string) => page.locator(selector).first().evaluate((el) => {
    const s = getComputedStyle(el);
    const b = getComputedStyle(el.querySelector(".body")!);
    return [s.display, s.paddingTop, s.paddingBottom, s.gap, b.fontSize, b.fontWeight, b.lineHeight, b.color];
  });
  const glance = await style(".glance-card .insight");
  await page.goto("/#/money");
  await expect(page.locator(".analysis .insight").first()).toBeVisible();
  expect(await style(".analysis .insight")).toEqual(glance);

  await page.goto("/#/today");
  await page.locator("[data-action='today-sheet'][data-card='glance']").click();
  await expect(page.locator(".today-sheet .glance-section, .today-sheet .glance-list > li").first()).toBeVisible();
});
