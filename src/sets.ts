const PREFIX = "duo-hub-sets:";

export function setStorageKey(date: string, exerciseName: string): string {
  return `${PREFIX}${date}:${exerciseName}`;
}

export function readCheckedSets(date: string, exerciseName: string, rounds: number): boolean[] {
  const raw = localStorage.getItem(setStorageKey(date, exerciseName));
  const empty = Array.from({ length: rounds }, () => false);
  if (!raw) return empty;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return empty;
    return Array.from({ length: rounds }, (_, index) => parsed[index] === true);
  } catch {
    return empty;
  }
}

export function writeCheckedSets(date: string, exerciseName: string, checked: boolean[]): void {
  localStorage.setItem(setStorageKey(date, exerciseName), JSON.stringify(checked));
}

export function toggleCheckedSet(
  date: string,
  exerciseName: string,
  rounds: number,
  index: number,
): boolean[] {
  const next = readCheckedSets(date, exerciseName, rounds);
  if (index < 0 || index >= rounds) return next;
  next[index] = !next[index];
  writeCheckedSets(date, exerciseName, next);
  return next;
}
