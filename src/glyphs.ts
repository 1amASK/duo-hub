export type MoveGlyph = "walk" | "calf" | "swing" | "stretch" | "mobility" | "agility" | "rope" | "strength";

export type MoveSection = "warmup" | "agility" | "cooldown" | "strength";

const GLYPHS: Record<MoveGlyph, string> = {
  walk: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="13" cy="5" r="2"/><path d="M8 21l2.2-6.2L8 12l3-4 3 2 3 1"/><path d="M10.2 14.8L14 21"/></svg>',
  calf: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 20V9l3-4 3 3v12"/><path d="M8 14h6"/><path d="M16 20v-5l2-2"/></svg>',
  swing: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="5" r="2"/><path d="M8 7v6l-2 8"/><path d="M8 13h5l5-6"/><path d="M13 13l3 8"/></svg>',
  stretch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="5" r="2"/><path d="M12 7v5l-5 3"/><path d="M12 12l5 3"/><path d="M7 21l2-6 3 2 3-2 2 6"/></svg>',
  mobility: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="7"/><path d="M12 5v3M12 16v3M5 12h3M16 12h3"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/></svg>',
  agility: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 16l4-8 4 5 3-7 5 10"/><path d="M4 19h16"/></svg>',
  rope: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M7 4c0 6 10 6 10 12 0 3-2 4-5 4s-5-1-5-4"/><path d="M7 4v3M17 16v4"/></svg>',
  strength: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true"><path d="M6.5 7v10M17.5 7v10M3.5 9.5v5M20.5 9.5v5M6.5 12h11"/></svg>',
};

export function classifyMove(name: string, group: string): MoveGlyph {
  const text = `${name} ${group}`.toLowerCase();
  if (/\b(rope|jump rope)\b/.test(text)) return "rope";
  if (/\bcalf\b/.test(text)) return "calf";
  if (/\bswing/.test(text)) return "swing";
  if (/\bstretch/.test(text)) return "stretch";
  if (/\b(agility|drill|quick[- ]?feet)\b/.test(text)) return "agility";
  if (/\b(march|walk|carry)\b/.test(text)) return "walk";
  if (/\b(circle|mobility|ankle|hip|bridge)\b/.test(text)) return "mobility";
  if (/\bwarm/.test(group.toLowerCase())) return "mobility";
  if (/\bcool/.test(group.toLowerCase())) return "stretch";
  return "strength";
}

export function sectionTone(group: string): MoveSection {
  const text = group.toLowerCase();
  if (text.includes("warm")) return "warmup";
  if (text.includes("agility") || text.includes("speed")) return "agility";
  if (text.includes("cool")) return "cooldown";
  return "strength";
}

export function glyphSvg(name: string, group: string): string {
  return GLYPHS[classifyMove(name, group)];
}
