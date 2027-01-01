const PREFIX = "duo-hub-check:";

export function scheduleCheckKey(date: string, start: string, label: string): string {
  return `${PREFIX}${date}:${start}:${label}`;
}

export function isScheduleChecked(date: string, start: string, label: string): boolean {
  return localStorage.getItem(scheduleCheckKey(date, start, label)) === "1";
}

export function toggleScheduleCheck(date: string, start: string, label: string): boolean {
  const next = !isScheduleChecked(date, start, label);
  localStorage.setItem(scheduleCheckKey(date, start, label), next ? "1" : "0");
  return next;
}
