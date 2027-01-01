import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = resolve(".");
const SKIP = new Set(["node_modules", "dist", "test-results", ".git", "playwright-report", "staged-snapshot"]);
// SHA-256 of lower-cased strings from older real snapshots. Stored as hashes so the
// real values themselves are not committed. Checked as substrings of the lower-cased text.
const FORBIDDEN_HASHES = [
  "c72ef2e6e70b703b7bd193a1800d9dbbb956be88041236263ed96c85d6484e4c",
  "1a82b01765d97fe529c7f2a62f31cee014d423a195322d202ebe6172f1e58fd2",
  "60f0ea7c4a4ae1fd39da3e64811f2eb46807ebb021f1a75e183579e5a716f97f",
  "0345a85fb81ccba91aa7edb43bf981d9a663c5ff55d302efa50a13e62b1b877c",
  "9f4da53f780dc6a72280587ca1f319e1c60d422d1d0c04c071a40e5150a52c7a",
  "c369f65d494e0f3dfaf82e2915d6af234d3608bc63b1c2aee667b6b76ab0f288",
  "ad99ee42c0697904946dd1a01d24be70f28be0a7116f88ca3bf8e973a8fcbd34",
  "52e5b6050e9e7ba7c68f8d0f1af43ce895580ad63934263a3b80f6bb3be2d5f1",
  "5d89b32e6ec57490fc79bed47bfc75e24663ad1fb04eccbcca6118f0dd8e9068",
  "bcdc6d336b2db36923f12c45f2c914b81dafc374cfdd3b3f097b0b576fec8555",
  "10e9e5131e21b719e0cd47a4d1bc75feb94d1fecb88e26462d2a61d349b41465",
  "f479335aedf0d3a8139c1cea6585d38074eaafd812534da4bc42b477645ca0a9",
  "bb0f5abb7b8a4bebdcd30a7508609c86d6f65d15a57b68e6b5a41707e6072646",
  "7367712d02eff8ad13be377982dfad29cba881dfd009d4144a455eb601e16741",
  "7f8e1635434285b854780f3142ac04b2be0e025173809f144ef33d0ed9bb28d5",
  "61da1cf4629053e918a0c2a9fe70fdcbc75761a7aca2c190a6fd15c7f8132a2d",
  "41daae68eda03dbe026b94820f1ebca46d0ed72fd3481c7048c1fe3ab856579d",
  "28668a58793b3bc55a1f35d6ab3fec571784b996e2a8c0ce761d21e29e757ab7",
  "7e869433fad1b4026b142872836de426c22b3441541c26b3a1207ee6c7e9aaa7",
  "ca7a27d654178554754cde4e40c4f6a73804d7b7e503d0b262a4334a03a47c9b",
  "27bed455a89c438cd9cd1fae1d049a9b8a79f33f4b28fbdb0cc07b589d37babb",
  "2e1b764ab210ad00f224a159d0c14de688789d753e9a007d9e77a21ab53a75d0",
  "fdb741439926844030874a13c221ae6a6fe33a93c9b6f94ba8f8f2355830ea62",
  "1ce433dc392641f5103bbbaf6081aef25de706140d89696ee705e6616e64d3b9",
  "349d859ea3f923d3c81855ec6827f02e39743e0157de4d42ae5e4e138f5bd237",
  "19574e891fa41f39911ad5d6f243cccbb5024f5b264196215017bf8221256ca8",
  "44382ce9caee90d2dd7fdb7f1033e78084a4c36bda9f546037b34d6c9cbd647a",
  "19f218519b7af69b9d05ce0531d5eacf68d82ce7c7c657f4168e8d8cd6455e4a",
];

function forbiddenHits(text: string): number {
  const lower = text.toLowerCase();
  const wanted = new Set(FORBIDDEN_HASHES);
  let hits = 0;
  // Only the lengths of the original strings are tried.
  const lengths = [4, 5, 6, 7, 8, 9, 11, 12, 13, 15, 16, 17, 18, 21, 25];
  for (let i = 0; i < lower.length; i += 1) {
    for (const len of lengths) {
      if (i + len > lower.length) break;
      const digest = createHash("sha256").update(lower.substring(i, i + len)).digest("hex");
      if (wanted.has(digest)) hits += 1;
    }
  }
  return hits;
}

function walk(dir: string, files: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    if (SKIP.has(entry)) continue;
    const path = join(dir, entry);
    const stat = statSync(path);
    if (stat.isDirectory()) walk(path, files);
    else if (/\.(json|md|ts|css|html|txt)$/.test(entry) && !path.endsWith("tests/privacy.test.ts") && entry !== "package-lock.json") files.push(path);
  }
  return files;
}

describe("sample data privacy", () => {
  it("keeps invented sample values and drops the old real snapshot strings", () => {
    const sample = readFileSync(resolve("sample-snapshot.json"), "utf8");
    expect(sample).toContain("Sample Strength");
    expect(sample).toContain('"last4": "0001"');
    expect(sample).toContain('"target": 920');
    expect(sample).toContain('"cap": 1100');
    expect(forbiddenHits(sample)).toBe(0);
  });

  it("does not leave the old real snapshot strings in source, tests, or docs", () => {
    const hits: string[] = [];
    for (const file of walk(ROOT)) {
      const text = readFileSync(file, "utf8");
      if (forbiddenHits(text) > 0) hits.push(file);
    }
    expect(hits).toEqual([]);
  }, 30000);
});
