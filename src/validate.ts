import type {
  Account,
  BudgetLine,
  Cadence,
  Chip,
  Exercise,
  HubConfig,
  MoneySection,
  PaceStatus,
  ParseResult,
  RecurringBill,
  ScheduleBlock,
  ScheduleDay,
  ScheduleSection,
  Snapshot,
  Superset,
  TodaySection,
  ValidationIssue,
  Workout,
} from "./types";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MONTH = /^\d{4}-\d{2}$/;
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;
const LAST4 = /^\d{4}$/;

function issue(path: string, message: string): ValidationIssue {
  return { path, message };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asInteger(value: unknown): number | null {
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

function parseChip(value: unknown, path: string, issues: ValidationIssue[]): Chip | null {
  if (!isRecord(value)) {
    issues.push(issue(path, "Chip must be an object"));
    return null;
  }
  const label = asString(value.label);
  const chipValue = asString(value.value);
  if (!label || !chipValue) {
    issues.push(issue(path, "Chip needs label and value"));
    return null;
  }
  return { label, value: chipValue };
}

function parseExercise(value: unknown, path: string, issues: ValidationIssue[]): Exercise | null {
  if (!isRecord(value)) {
    issues.push(issue(path, "Exercise must be an object"));
    return null;
  }
  const name = asString(value.name);
  if (!name) {
    issues.push(issue(`${path}.name`, "Exercise name is required"));
    return null;
  }
  const lines = Array.isArray(value.lines)
    ? value.lines.filter((line): line is string => typeof line === "string" && line.length > 0)
    : [];
  if (lines.length === 0) {
    issues.push(issue(`${path}.lines`, "Exercise needs at least one labeled line"));
  }
  const image =
    value.image === null || value.image === undefined
      ? null
      : asString(value.image);
  if (value.image !== undefined && value.image !== null && image === null) {
    issues.push(issue(`${path}.image`, "Image must be a string or null"));
  }
  const alt =
    value.alt === null || value.alt === undefined ? null : asString(value.alt);
  return {
    name,
    image: image && image.length > 0 ? image : null,
    lines: lines.length > 0 ? lines : ["Details unavailable"],
    alt: alt && alt.length > 0 ? alt : null,
  };
}

function parseSuperset(value: unknown, path: string, issues: ValidationIssue[]): Superset | null {
  if (!isRecord(value)) {
    issues.push(issue(path, "Superset must be an object"));
    return null;
  }
  const title = asString(value.title);
  const rounds = asInteger(value.rounds);
  const restSec = asInteger(value.restSec);
  if (!title || rounds === null || rounds < 1 || restSec === null || restSec < 0) {
    issues.push(issue(path, "Superset needs title, rounds, and restSec"));
    return null;
  }
  const exercises = Array.isArray(value.exercises)
    ? value.exercises
        .map((exercise, index) => parseExercise(exercise, `${path}.exercises[${index}]`, issues))
        .filter((exercise): exercise is Exercise => exercise !== null)
    : [];
  if (!Array.isArray(value.exercises)) {
    issues.push(issue(`${path}.exercises`, "Exercises must be an array"));
  }
  return { title, rounds, restSec, exercises };
}

function parseWorkout(value: unknown, path: string, issues: ValidationIssue[]): Workout | null {
  if (!isRecord(value)) {
    issues.push(issue(path, "Workout must be an object"));
    return null;
  }
  const name = asString(value.name);
  const window = asString(value.window);
  const focus = asString(value.focus);
  if (!name || !window || !focus) {
    issues.push(issue(path, "Workout needs name, window, and focus"));
    return null;
  }
  const chips = Array.isArray(value.chips)
    ? value.chips
        .map((chip, index) => parseChip(chip, `${path}.chips[${index}]`, issues))
        .filter((chip): chip is Chip => chip !== null)
    : [];
  const supersets = Array.isArray(value.supersets)
    ? value.supersets
        .map((superset, index) => parseSuperset(superset, `${path}.supersets[${index}]`, issues))
        .filter((superset): superset is Superset => superset !== null)
    : [];
  return {
    name,
    window,
    focus,
    chips,
    warmup: asString(value.warmup) ?? undefined,
    cooldown: asString(value.cooldown) ?? undefined,
    sourceNote: asString(value.sourceNote) ?? undefined,
    supersets,
  };
}

function parseToday(value: unknown, issues: ValidationIssue[]): TodaySection | null {
  if (!isRecord(value)) {
    issues.push(issue("today", "today must be an object"));
    return null;
  }
  const date = asString(value.date);
  const dayType = asString(value.dayType);
  if (!date || !ISO_DATE.test(date) || !dayType) {
    issues.push(issue("today", "today needs date and dayType"));
    return null;
  }
  const workout = parseWorkout(value.workout, "today.workout", issues);
  if (!workout) return null;
  return {
    date,
    dayType,
    note: asString(value.note) ?? undefined,
    workout,
  };
}

function parseBlock(value: unknown, path: string, issues: ValidationIssue[]): ScheduleBlock | null {
  if (!isRecord(value)) {
    issues.push(issue(path, "Block must be an object"));
    return null;
  }
  const start = asString(value.start);
  const label = asString(value.label);
  if (!start || !HHMM.test(start) || !label) {
    issues.push(issue(path, "Block needs start HH:MM and label"));
    return null;
  }
  let end: string | null = null;
  if (value.end !== undefined && value.end !== null) {
    const parsedEnd = asString(value.end);
    if (!parsedEnd || !HHMM.test(parsedEnd)) {
      issues.push(issue(`${path}.end`, "end must be HH:MM or null"));
    } else {
      end = parsedEnd;
    }
  }
  return {
    start,
    end,
    label,
    kind: asString(value.kind) ?? undefined,
  };
}

function parseScheduleDay(value: unknown, path: string, issues: ValidationIssue[]): ScheduleDay | null {
  if (!isRecord(value)) {
    issues.push(issue(path, "Schedule day must be an object"));
    return null;
  }
  const date = asString(value.date);
  if (!date || !ISO_DATE.test(date)) {
    issues.push(issue(`${path}.date`, "Schedule day needs an ISO date"));
    return null;
  }
  const blocks = Array.isArray(value.blocks)
    ? value.blocks
        .map((block, index) => parseBlock(block, `${path}.blocks[${index}]`, issues))
        .filter((block): block is ScheduleBlock => block !== null)
    : [];
  if (!Array.isArray(value.blocks)) {
    issues.push(issue(`${path}.blocks`, "blocks must be an array"));
  }
  return { date, blocks };
}

function parseSchedule(value: unknown, issues: ValidationIssue[]): ScheduleSection | null {
  if (!isRecord(value) || !Array.isArray(value.days)) {
    issues.push(issue("schedule", "schedule.days must be an array"));
    return null;
  }
  const days = value.days
    .map((day, index) => parseScheduleDay(day, `schedule.days[${index}]`, issues))
    .filter((day): day is ScheduleDay => day !== null);
  return { days };
}

function parsePaceStatus(value: unknown, issues: ValidationIssue[]): PaceStatus {
  if (value === "on_track" || value === "watch" || value === "over") return value;
  issues.push(issue("money.paceStatus", "paceStatus must be on_track, watch, or over"));
  return "watch";
}

function parseLine(value: unknown, path: string, issues: ValidationIssue[]): BudgetLine | null {
  if (!isRecord(value)) {
    issues.push(issue(path, "Budget line must be an object"));
    return null;
  }
  const name = asString(value.name);
  const spent = asNumber(value.spent);
  const budget = asNumber(value.budget);
  if (!name || spent === null || budget === null) {
    issues.push(issue(path, "Budget line needs name, spent, and budget"));
    return null;
  }
  return { name, spent, budget };
}

function parseAccount(value: unknown, path: string, issues: ValidationIssue[]): Account | null {
  if (!isRecord(value)) {
    issues.push(issue(path, "Account must be an object"));
    return null;
  }
  const label = asString(value.label);
  const balance = asNumber(value.balance);
  if (!label || balance === null) {
    issues.push(issue(path, "Account needs label and balance"));
    return null;
  }
  let last4: string | null = null;
  if (value.last4 !== undefined && value.last4 !== null) {
    const parsed = asString(value.last4);
    if (!parsed || !LAST4.test(parsed)) {
      issues.push(issue(`${path}.last4`, "last4 must be exactly four digits"));
    } else {
      last4 = parsed;
    }
  }
  const asOf =
    value.asOf === undefined || value.asOf === null ? null : asString(value.asOf);
  return { label, last4, balance, asOf };
}

function parseCadence(value: unknown): Cadence | null {
  if (value === "weekly" || value === "monthly" || value === "yearly") return value;
  return null;
}

function parseRecurring(value: unknown, path: string, issues: ValidationIssue[]): RecurringBill | null {
  if (!isRecord(value)) {
    issues.push(issue(path, "Recurring bill must be an object"));
    return null;
  }
  const name = asString(value.name);
  const amount = asNumber(value.amount);
  const cadence = parseCadence(value.cadence);
  if (!name || amount === null || !cadence) {
    issues.push(issue(path, "Recurring bill needs name, amount, and cadence"));
    return null;
  }
  return {
    name,
    amount,
    cadence,
    approx: value.approx === true,
  };
}

function parseMoney(value: unknown, issues: ValidationIssue[]): MoneySection | null {
  if (!isRecord(value)) {
    issues.push(issue("money", "money must be an object"));
    return null;
  }
  const month = asString(value.month);
  const spent = asNumber(value.spent);
  const target = asNumber(value.target);
  const cap = asNumber(value.cap);
  const projected = asNumber(value.projected);
  if (!month || !MONTH.test(month) || spent === null || target === null || cap === null || projected === null) {
    issues.push(issue("money", "money needs month, spent, target, cap, and projected"));
    return null;
  }
  const lines = Array.isArray(value.lines)
    ? value.lines
        .map((line, index) => parseLine(line, `money.lines[${index}]`, issues))
        .filter((line): line is BudgetLine => line !== null)
    : [];
  const accounts = Array.isArray(value.accounts)
    ? value.accounts
        .map((account, index) => parseAccount(account, `money.accounts[${index}]`, issues))
        .filter((account): account is Account => account !== null)
    : [];
  const recurring = Array.isArray(value.recurring)
    ? value.recurring
        .map((bill, index) => parseRecurring(bill, `money.recurring[${index}]`, issues))
        .filter((bill): bill is RecurringBill => bill !== null)
    : [];
  return {
    month,
    updatedAt: asString(value.updatedAt) ?? undefined,
    spent,
    target,
    cap,
    projected,
    paceStatus: parsePaceStatus(value.paceStatus, issues),
    paceLabel: asString(value.paceLabel) ?? undefined,
    paceDetail: asString(value.paceDetail) ?? undefined,
    dayOfMonth: asInteger(value.dayOfMonth) ?? undefined,
    daysInMonth: asInteger(value.daysInMonth) ?? undefined,
    recurringMonthly: asNumber(value.recurringMonthly) ?? undefined,
    lines,
    accounts,
    recurring,
  };
}

function parseConfig(value: unknown, issues: ValidationIssue[]): HubConfig {
  if (!isRecord(value)) {
    issues.push(issue("config", "config must be an object"));
    return { chatUrl: "" };
  }
  const chatUrl = asString(value.chatUrl);
  if (chatUrl === null) {
    issues.push(issue("config.chatUrl", "chatUrl must be a string"));
    return { chatUrl: "" };
  }
  return { chatUrl };
}

export function parseSnapshot(raw: unknown): ParseResult {
  const issues: ValidationIssue[] = [];
  if (!isRecord(raw)) {
    return { ok: false, snapshot: null, issues: [issue("$", "Snapshot must be a JSON object")] };
  }

  const schemaVersion = asInteger(raw.schemaVersion);
  if (schemaVersion !== 1) {
    issues.push(issue("schemaVersion", "schemaVersion must be 1"));
  }

  const generatedAt = asString(raw.generatedAt);
  if (!generatedAt || Number.isNaN(Date.parse(generatedAt))) {
    issues.push(issue("generatedAt", "generatedAt must be an ISO date-time"));
  }

  const today = parseToday(raw.today, issues);
  const schedule = parseSchedule(raw.schedule, issues);
  const money = parseMoney(raw.money, issues);
  const config = parseConfig(raw.config, issues);

  if (!generatedAt || !today || !schedule || !money) {
    return { ok: false, snapshot: null, issues };
  }

  const snapshot: Snapshot = {
    schemaVersion: 1,
    generatedAt,
    timezone: "America/Los_Angeles",
    today,
    schedule,
    money,
    config,
  };

  return { ok: issues.length === 0, snapshot, issues };
}

export function parseSnapshotJson(text: string): ParseResult {
  try {
    return parseSnapshot(JSON.parse(text) as unknown);
  } catch {
    return {
      ok: false,
      snapshot: null,
      issues: [issue("$", "Snapshot is not valid JSON")],
    };
  }
}
