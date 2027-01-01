import { describe, expect, it } from "vitest";
import { glanceBullets } from "../src/glance";
import { ACCESS, denyScopedCredentialElsewhere, toWidgetData, WIDGET_PATH } from "../worker/widget";
import worker from "../worker/index";
import type { Snapshot } from "../src/types";
import sampleRaw from "../sample-snapshot.json";

const sample = () => JSON.parse(JSON.stringify(sampleRaw)) as Snapshot;

describe("widget feed data", () => {
  it("returns the Today tab's At A Glance bullets, weather, budget and updatedAt", () => {
    const s = sample();
    const now = new Date(s.today.date + "T20:00:00Z");
    const d = toWidgetData(s, now);
    expect(d.version).toBe(1);
    expect(d.updatedAt).toBe(s.generatedAt);
    expect(d.generatedAt).toBe(s.generatedAt);
    expect(d.previousDay).toBe(false);
    expect(d.atAGlance).toEqual(glanceBullets(s));
    expect(d.weather?.summary ?? null).not.toBeUndefined();
    expect(d.budget?.target).toBe(s.money.target);
    expect(d.budget?.cap).toBe(s.money.cap);
    const text = JSON.stringify(d);
    for (const a of (s.money as unknown as { accounts?: { last4?: string | null }[] }).accounts ?? []) {
      if (a.last4) expect(text.includes('"last4"')).toBe(false);
    }
    expect(text).not.toMatch(/"accounts"|"transactions"|"last4"/);
  });

  it("hides weather and At A Glance when the snapshot is from a previous day", () => {
    const s = sample();
    const d = toWidgetData(s, new Date(Date.parse(s.today.date + "T20:00:00Z") + 3 * 86400000));
    expect(d.previousDay).toBe(true);
    expect(d.weather).toBeNull();
    expect(d.atAGlance).toEqual([]);
  });

  it("drops a bullet that shows a stored account last four", () => {
    const s = sample();
    (s.money as unknown as { accounts: { label: string; last4: string }[] }).accounts = [{ label: "Checking", last4: "4321" }];
    s.today.glance = "Pay the card 4321 today. Walk outside.";
    const d = toWidgetData(s, new Date(s.today.date + "T20:00:00Z"));
    expect(d.atAGlance.join(" ")).not.toContain("4321");
  });
});

describe("service token route scoping", () => {
  const req = (path: string, clientId?: string) =>
    new Request("https://duo-hub.pages.dev" + path, clientId ? { headers: { "CF-Access-Client-Id": clientId } } : undefined);

  it("keeps each service token on its own routes", () => {
    expect(denyScopedCredentialElsewhere(req("/api/queue/pending", ACCESS.widgetClientId), {})?.status).toBe(403);
    expect(denyScopedCredentialElsewhere(req("/", ACCESS.widgetClientId), {})?.status).toBe(403);
    expect(denyScopedCredentialElsewhere(req("/snapshot.json", ACCESS.boxSyncClientId), {})?.status).toBe(403);
    expect(denyScopedCredentialElsewhere(req(WIDGET_PATH, ACCESS.boxSyncClientId), {})?.status).toBe(403);
    expect(denyScopedCredentialElsewhere(req("/api/queue/pending", ACCESS.boxSyncClientId), {})).toBeNull();
    expect(denyScopedCredentialElsewhere(req("/api/queue/ack", ACCESS.boxSyncClientId), {})).toBeNull();
    expect(denyScopedCredentialElsewhere(req("/api/state"), {})).toBeNull();
  });

  it("refuses the widget endpoint on preview hosts and without an Access JWT", async () => {
    const preview = await worker.fetch(new Request("https://2a34f220.duo-hub.pages.dev/api/widget.json"), {});
    expect(preview.status).toBe(404);
    const noJwt = await worker.fetch(new Request("https://duo-hub.pages.dev/api/widget.json"), {
      ASSETS: { fetch: async () => new Response(JSON.stringify(sample())) },
    });
    expect(noJwt.status).toBe(403);
    const post = await worker.fetch(new Request("https://duo-hub.pages.dev/snapshot.json", {
      headers: { "CF-Access-Client-Id": ACCESS.widgetClientId },
    }), { ASSETS: { fetch: async () => new Response("asset") } });
    expect(post.status).toBe(403);
  });
});

