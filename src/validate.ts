import { validateCalendarSnapshot } from "./calendar-snapshot";
import type {
  Account,
  BudgetLine,
  Cadence,
  Chip,
  CourseraBlock,
  CourseraChallenge,
  Exercise,
  ExerciseCues,
  Freshness,
  Holding,
  HubConfig,
  MoneyPace,
  MoneySection,
  MoveBlock,
  NetWorth,
  NetWorthPoint,
  PaceStatus,
  ParseResult,
  RecurringBill,
  Reminder,
  ScheduleBlock,
  ScheduleDetailSections,
  ScheduleDetailStep,
  ScheduleDay,
  ScheduleSection,
  Snapshot,
  Superset,
  AppleReminderItem,
  RemindersSection,
  TodaySection,
  Transaction,
  WorkAgendaItem,
  WorkGroup,
  WorkSection,
  TspHolding,
  UpcomingBill,
  ValidationIssue,
  Weather,
  WeatherHour,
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

function stringList(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0) : [];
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

function parseCues(value: unknown): ExerciseCues | undefined {
  if (!isRecord(value)) return undefined;
  const cues: ExerciseCues = {
    setup: asString(value.setup) ?? undefined,
    move: asString(value.move) ?? undefined,
    avoid: asString(value.avoid) ?? undefined,
  };
  return cues.setup || cues.move || cues.avoid ? cues : undefined;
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
  let lines = stringList(value.lines);
  if (lines.length === 0) {
    const built: string[] = [];
    const sets = asInteger(value.sets);
    const reps = asString(value.reps) ?? (asInteger(value.reps) !== null ? String(value.reps) : null);
    const weight = asString(value.weight);
    if (sets !== null) built.push(`Sets: ${sets}`);
    if (reps) built.push(`Reps: ${reps}`);
    if (weight) built.push(`Weight: ${weight}`);
    lines = built;
  }
  if (lines.length === 0) {
    issues.push(issue(`${path}.lines`, "Exercise needs at least one labeled line"));
  }
  const image = value.image === null || value.image === undefined ? null : asString(value.image);
  const alt = value.alt === null || value.alt === undefined ? null : asString(value.alt);
  const alternatives = stringList(value.alternatives);
  if (alt) alternatives.unshift(alt);
  return {
    name,
    image: image && image.length > 0 ? image : null,
    lines: lines.length > 0 ? lines : ["Details unavailable"],
    alt: alt && alt.length > 0 ? alt : alternatives[0] ?? null,
    rest: asString(value.rest) ?? undefined,
    restSeconds: (() => {
      const s = asNumber(value.restSeconds);
      return s !== null && s >= 0 ? s : undefined;
    })(),
    tempo: asString(value.tempo) ?? undefined,
    alternatives,
    cues: parseCues(value.cues),
    pictureNote: asString(value.pictureNote) ?? undefined,
    durationSeconds: (() => {
      const s = asNumber(value.durationSeconds);
      return s !== null && s > 0 ? s : undefined;
    })(),
    intervals: (() => {
      const iv = value.intervals;
      if (!isRecord(iv)) return undefined;
      const work = asNumber(iv.work);
      const rest = asNumber(iv.rest);
      const rounds = asInteger(iv.rounds);
      if (work === null || work <= 0 || rounds === null || rounds < 1) return undefined;
      return { work, rest: rest !== null && rest >= 0 ? rest : 0, rounds };
    })(),
  };
}

function parseMoveBlock(value: unknown, path: string, issues: ValidationIssue[], fallbackTitle: string): MoveBlock | undefined {
  if (typeof value === "string" && value.length > 0) {
    return { title: fallbackTitle, time: value, moves: [] };
  }
  if (!isRecord(value)) return undefined;
  const moves = Array.isArray(value.moves)
    ? value.moves
        .map((move, index) => parseExercise(move, `${path}.moves[${index}]`, issues))
        .filter((move): move is Exercise => move !== null)
    : [];
  return {
    title: asString(value.title) ?? fallbackTitle,
    time: asString(value.time) ?? undefined,
    moves,
  };
}

function parseSuperset(value: unknown, path: string, issues: ValidationIssue[]): Superset | null {
  if (!isRecord(value)) {
    issues.push(issue(path, "Superset must be an object"));
    return null;
  }
  const title = asString(value.title);
  const rounds = asInteger(value.rounds);
  const restSec = asInteger(value.restSec) ?? 0;
  if (!title || rounds === null || rounds < 1) {
    issues.push(issue(path, "Superset needs title and rounds"));
    return null;
  }
  const exercises = Array.isArray(value.exercises)
    ? value.exercises
        .map((exercise, index) => parseExercise(exercise, `${path}.exercises[${index}]`, issues))
        .filter((exercise): exercise is Exercise => exercise !== null)
    : [];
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
  const finishers = Array.isArray(value.finishers)
    ? value.finishers
        .map((exercise, index) => parseExercise(exercise, `${path}.finishers[${index}]`, issues))
        .filter((exercise): exercise is Exercise => exercise !== null)
    : [];
  const warmupBlock = parseMoveBlock(value.warmup, `${path}.warmup`, issues, "Warm-up");
  const cooldownBlock = parseMoveBlock(value.cooldown, `${path}.cooldown`, issues, "Cool-down");
  return {
    name,
    window,
    focus,
    chips,
    warmup: typeof value.warmup === "string" ? value.warmup : warmupBlock?.time,
    cooldown: typeof value.cooldown === "string" ? value.cooldown : cooldownBlock?.time,
    sourceNote: asString(value.sourceNote) ?? undefined,
    order: asString(value.order) ?? undefined,
    equipment: asString(value.equipment) ?? undefined,
    notes: stringList(value.notes),
    badDay: asString(value.badDay) ?? undefined,
    warmupBlock,
    cooldownBlock,
    finishers,
    supersets,
  };
}

function parseChallenge(value: unknown): CourseraChallenge | null {
  if (typeof value === "string" && value.length > 0) return { title: value };
  if (!isRecord(value)) return null;
  const title = asString(value.title) ?? asString(value.name) ?? asString(value.label);
  if (!title) return null;
  const due = asString(value.due) ?? asString(value.dueDate) ?? undefined;
  return { title, due: due && due.length > 0 ? due : undefined };
}

function parseCoursera(value: unknown): CourseraBlock | undefined {
  if (!isRecord(value)) return undefined;
  const course = asString(value.course);
  if (!course) return undefined;
  return {
    course,
    percent: asNumber(value.percent) ?? undefined,
    module: asString(value.module) ?? undefined,
    nextLesson: asString(value.nextLesson) ?? undefined,
    challenges: Array.isArray(value.challenges)
      ? value.challenges.map(parseChallenge).filter((item): item is CourseraChallenge => item !== null)
      : [],
    note: asString(value.note) ?? undefined,
  };
}

function parseReminder(value: unknown): Reminder | null {
  if (typeof value === "string" && value.length > 0) return { title: value };
  if (!isRecord(value)) return null;
  const title = asString(value.title);
  if (!title) return null;
  return { title, detail: asString(value.detail) ?? undefined, kind: asString(value.kind) ?? undefined };
}

function parseWeatherHour(value: unknown): WeatherHour | null {
  if (!isRecord(value)) return null;
  const time = asString(value.time);
  const temp = asString(value.temp);
  if (!time || !temp) return null;
  return { time, temp, summary: asString(value.summary) ?? undefined };
}

function parseWeather(value: unknown): Weather | undefined {
  if (!isRecord(value)) return undefined;
  const hourly = Array.isArray(value.hourly)
    ? value.hourly.map(parseWeatherHour).filter((item): item is WeatherHour => item !== null)
    : undefined;
  const weather: Weather = {
    high: asString(value.high) ?? undefined,
    low: asString(value.low) ?? undefined,
    summary: asString(value.summary) ?? undefined,
    hourly: hourly && hourly.length > 0 ? hourly : undefined,
  };
  return weather.high || weather.low || weather.summary || weather.hourly ? weather : undefined;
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
  const reminders = Array.isArray(value.reminders)
    ? value.reminders.map(parseReminder).filter((item): item is Reminder => item !== null)
    : [];
  return {
    date,
    dayType,
    note: asString(value.note) ?? undefined,
    glance: asString(value.glance) ?? undefined,
    glanceItems: parseGlanceItems(value.glanceItems),
    coursera: parseCoursera(value.coursera),
    reminders,
    weather: parseWeather(value.weather),
    workout,
    ...(value.calendar !== undefined ? calendarField(value.calendar) : {}),
  };
}


function parseGlanceItems(value: unknown): TodaySection["glanceItems"] {
  if (!Array.isArray(value)) return undefined;
  const kinds = new Set(["workout", "study", "calendar", "bill", "reminder", "budget", "other"]);
  const tabs = new Set(["workouts", "schedule", "money", "reminders"]);
  const items = value.flatMap((raw) => {
    if (!isRecord(raw)) return [];
    const id = asString(raw.id);
    const short = asString(raw.short);
    const kind = asString(raw.kind);
    if (!id || !short || !kind || !kinds.has(kind)) return [];
    const detail = isRecord(raw.detail) ? raw.detail : {};
    let link: { label: string; tab: "workouts" | "schedule" | "money" | "reminders" } | null = null;
    if (isRecord(raw.link)) {
      const label = asString(raw.link.label);
      const tab = asString(raw.link.tab);
      if (label && tab && tabs.has(tab)) link = { label, tab: tab as "workouts" | "schedule" | "money" | "reminders" };
    }
    return [{ id, short, kind: kind as "workout" | "study" | "calendar" | "bill" | "reminder" | "budget" | "other", detail: detail as never, link }];
  });
  return items.length ? items : undefined;
}

function parseDetailSteps(value: unknown): ScheduleDetailStep[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!isRecord(item)) return [];
    const text = asString(item.text);
    if (!text) return [];
    const minutes = asNumber(item.minutes);
    const done = typeof item.done === "boolean" ? item.done : undefined;
    return [{
      text,
      ...(minutes !== null && minutes >= 0 ? { minutes } : {}),
      ...(done !== undefined ? { done } : {}),
    }];
  });
}

function parseDetailSections(value: unknown): ScheduleDetailSections | undefined {
  if (!isRecord(value)) return undefined;
  const goal = asString(value.goal) ?? undefined;
  const steps = parseDetailSteps(value.steps);
  const ifAble = parseDetailSteps(value.ifAble);
  const note = asString(value.note) ?? undefined;
  if (!goal && steps.length === 0 && ifAble.length === 0 && !note) return undefined;
  return {
    ...(goal ? { goal } : {}),
    ...(steps.length > 0 ? { steps } : {}),
    ...(ifAble.length > 0 ? { ifAble } : {}),
    ...(note ? { note } : {}),
  };
}

function parseBlock(value: unknown, path: string, issues: ValidationIssue[]): ScheduleBlock | null {
  if (!isRecord(value)) {
    issues.push(issue(path, "Block must be an object"));
    return null;
  }
  const start = asString(value.start);
  const title = asString(value.title);
  const label = asString(value.label) ?? title;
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
    title: title ?? undefined,
    detail: asString(value.detail) ?? undefined,
    detailSections: parseDetailSections(value.detailSections),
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
  return { date, blocks };
}

function parseSchedule(value: unknown, issues: ValidationIssue[]): ScheduleSection | null {
  if (!isRecord(value) || !Array.isArray(value.days)) {
    issues.push(issue("schedule", "schedule.days must be an array"));
    return null;
  }
  return {
    days: value.days
      .map((day, index) => parseScheduleDay(day, `schedule.days[${index}]`, issues))
      .filter((day): day is ScheduleDay => day !== null),
  };
}

function parsePaceStatus(value: unknown): PaceStatus | null {
  if (value === "on_track" || value === "watch" || value === "over") return value;
  return null;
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
  return { id: asString(value.id) ?? name, name, spent, budget };
}

function parseLast4(value: unknown, path: string, issues: ValidationIssue[]): string | null {
  if (value === undefined || value === null) return null;
  const parsed = asString(value);
  if (!parsed || !LAST4.test(parsed)) {
    issues.push(issue(path, "last4 must be exactly four digits"));
    return null;
  }
  return parsed;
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
  return {
    label,
    last4: parseLast4(value.last4, `${path}.last4`, issues),
    balance,
    asOf: value.asOf === undefined || value.asOf === null ? null : asString(value.asOf),
    group: asString(value.group) ?? undefined,
  };
}

function parseCadence(value: unknown): Cadence | null {
  if (value === "weekly" || value === "monthly" || value === "yearly") return value;
  return null;
}

function parseRecurring(value: unknown, path: string, issues: ValidationIssue[]): RecurringBill | null {
  if (!isRecord(value)) return null;
  const name = asString(value.name);
  const amount = asNumber(value.amount);
  const cadence = parseCadence(value.cadence);
  if (!name || amount === null || !cadence) {
    issues.push(issue(path, "Recurring bill needs name, amount, and cadence"));
    return null;
  }
  return { name, amount, cadence, approx: value.approx === true };
}

function parseNetWorth(value: unknown): NetWorth | undefined {
  if (!isRecord(value)) return undefined;
  const amount = asNumber(value.value);
  if (amount === null) return undefined;
  return {
    value: amount,
    delta: asNumber(value.delta) ?? undefined,
    since: asString(value.since) ?? undefined,
    trendNote: asString(value.trendNote) ?? undefined,
  };
}

function parseHistory(value: unknown): NetWorthPoint[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!isRecord(item)) return [];
    const date = asString(item.date);
    const amount = asNumber(item.value);
    if (!date || amount === null) return [];
    return [{ date, value: amount, ...(typeof item.estimated === "boolean" ? { estimated: item.estimated } : {}) }];
  });
}

function parseTransaction(value: unknown, path: string, issues: ValidationIssue[]): Transaction | null {
  if (!isRecord(value)) return null;
  const date = asString(value.date);
  const merchant = asString(value.merchant);
  const category = asString(value.category);
  const amount = asNumber(value.amount);
  if (!date || !merchant || !category || amount === null) {
    issues.push(issue(path, "Transaction needs date, merchant, category, and amount"));
    return null;
  }
  return {
    date,
    merchant,
    category,
    accountLast4: parseLast4(value.accountLast4, `${path}.accountLast4`, issues),
    amount,
    pending: value.pending === true,
    budgetCategoryId: asString(value.budgetCategoryId) ?? undefined,
    budgetAllocations: Array.isArray(value.budgetAllocations)
      ? value.budgetAllocations
          .filter((a): a is Record<string, unknown> => isRecord(a))
          .map((a) => ({ budgetCategoryId: asString(a.budgetCategoryId) ?? "", amount: asNumber(a.amount) ?? 0 }))
          .filter((a) => a.budgetCategoryId.length > 0)
      : undefined,
  };
}

function parseBill(value: unknown): UpcomingBill | null {
  if (!isRecord(value)) return null;
  const name = asString(value.name);
  const amount = asNumber(value.amount);
  const due = asString(value.due);
  if (!name || amount === null || !due) return null;
  return { name, amount, due, cadence: parseCadence(value.cadence) ?? undefined, estimated: value.estimated === true };
}

function parseHolding(value: unknown): Holding | null {
  if (!isRecord(value)) return null;
  const name = asString(value.name);
  const amount = asNumber(value.value);
  if (!name || amount === null) return null;
  return {
    name,
    value: amount,
    accountLast4: typeof value.accountLast4 === "string" && LAST4.test(value.accountLast4) ? value.accountLast4 : null,
  };
}

function parseTsp(value: unknown): TspHolding | undefined {
  if (!isRecord(value)) return undefined;
  const balance = asNumber(value.balance);
  const asOf = asString(value.asOf);
  if (balance === null || !asOf) return undefined;
  return {
    balance,
    asOf,
    name: asString(value.name) ?? undefined,
    label: asString(value.label) ?? undefined,
  };
}

function parsePace(value: unknown): MoneyPace | undefined {
  if (!isRecord(value)) return undefined;
  const status = parsePaceStatus(value.status);
  const projected = asNumber(value.projected);
  if (!status || projected === null) return undefined;
  return {
    status,
    projected,
    label: asString(value.label) ?? undefined,
    detail: asString(value.detail) ?? undefined,
    previousClose: asString(value.previousClose) ?? undefined,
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
  const paceStatus = parsePaceStatus(value.paceStatus) ?? parsePace(value.pace)?.status ?? "watch";
  if (!parsePaceStatus(value.paceStatus) && !parsePace(value.pace)) {
    issues.push(issue("money.paceStatus", "paceStatus must be on_track, watch, or over"));
  }
  return {
    month,
    updatedAt: asString(value.updatedAt) ?? undefined,
    spent,
    target,
    cap,
    projected,
    paceStatus,
    paceLabel: asString(value.paceLabel) ?? undefined,
    paceDetail: asString(value.paceDetail) ?? undefined,
    dayOfMonth: asInteger(value.dayOfMonth) ?? undefined,
    daysInMonth: asInteger(value.daysInMonth) ?? undefined,
    recurringMonthly: asNumber(value.recurringMonthly) ?? undefined,
    lines: Array.isArray(value.lines)
      ? value.lines.map((line, index) => parseLine(line, `money.lines[${index}]`, issues)).filter((line): line is BudgetLine => line !== null)
      : [],
    accounts: Array.isArray(value.accounts)
      ? value.accounts
          .map((account, index) => parseAccount(account, `money.accounts[${index}]`, issues))
          .filter((account): account is Account => account !== null)
      : [],
    recurring: Array.isArray(value.recurring)
      ? value.recurring
          .map((bill, index) => parseRecurring(bill, `money.recurring[${index}]`, issues))
          .filter((bill): bill is RecurringBill => bill !== null)
      : [],
    netWorth: parseNetWorth(value.netWorth),
    history: parseHistory(value.history),
    transactions: Array.isArray(value.transactions)
      ? value.transactions
          .map((item, index) => parseTransaction(item, `money.transactions[${index}]`, issues))
          .filter((item): item is Transaction => item !== null)
      : [],
    bills: Array.isArray(value.bills) ? value.bills.map(parseBill).filter((item): item is UpcomingBill => item !== null) : [],
    holdings: Array.isArray(value.holdings) ? value.holdings.map(parseHolding).filter((item): item is Holding => item !== null) : [],
    tsp: parseTsp(value.tsp),
    pace: parsePace(value.pace),
    assets: asNumber(value.assets) ?? undefined,
    liabilities: asNumber(value.liabilities) ?? undefined,
  };
}

function parseFreshness(value: unknown): Freshness | undefined {
  if (!isRecord(value)) return undefined;
  return {
    workout: asString(value.workout) ?? undefined,
    schedule: asString(value.schedule) ?? undefined,
    money: asString(value.money) ?? undefined,
    tsp: asString(value.tsp) ?? undefined,
  };
}

function parseConfig(value: unknown): HubConfig {
  if (!isRecord(value)) return { chatUrl: "" };
  return { chatUrl: asString(value.chatUrl) ?? "" };
}


function parseStatus(value: unknown): "ok" | "stale" | "unavailable" | undefined {
  return value === "ok" || value === "stale" || value === "unavailable" ? value : undefined;
}

function parseWorkGroup(value: unknown): WorkGroup | null {
  return value === "your_tasks" || value === "track" || value === "general" || value === "maybe" ? value : null;
}

function parseRemindersSection(value: unknown): RemindersSection | undefined {
  if (!isRecord(value) || !Array.isArray(value.items)) return undefined;
  const items: AppleReminderItem[] = [];
  for (const raw of value.items) {
    if (!isRecord(raw)) continue;
    const id = asString(raw.id);
    const title = asString(raw.title);
    const list = asString(raw.list);
    if (!id || !title || !list) continue;
    items.push({
      id,
      title,
      list,
      due: raw.due === null ? null : (asString(raw.due) ?? null),
      allDay: typeof raw.allDay === "boolean" ? raw.allDay : false,
      repeat: raw.repeat === null ? null : (asString(raw.repeat) ?? null),
      completed: typeof raw.completed === "boolean" ? raw.completed : false,
      notesExcerpt: raw.notesExcerpt === null ? null : (asString(raw.notesExcerpt) ?? undefined),
      ...(asString(raw.createdAt) ? { createdAt: asString(raw.createdAt) } : {}),
      ...(asString(raw.clientId) ? { clientId: asString(raw.clientId) } : {}),
    });
  }
  const shoppingCount = asInteger(value.shoppingCount);
  return {
    updatedAt: asString(value.updatedAt) ?? undefined,
    status: parseStatus(value.status),
    shoppingCount: shoppingCount !== null && shoppingCount >= 0 ? shoppingCount : undefined,
    items,
  };
}

function parseWorkSection(value: unknown): WorkSection | undefined {
  if (!isRecord(value) || !Array.isArray(value.items)) return undefined;
  const items: WorkAgendaItem[] = [];
  for (const raw of value.items) {
    if (!isRecord(raw)) continue;
    const id = asString(raw.id);
    const title = asString(raw.title);
    const group = parseWorkGroup(raw.group);
    if (!id || !title || !group) continue;
    const kind = raw.kind === "note" ? "note" : raw.kind === "task" ? "task" : undefined;
    items.push({
      id,
      notionPageId: raw.notionPageId === null ? null : (asString(raw.notionPageId) ?? null),
      date: raw.date === null ? null : (asString(raw.date) ?? null),
      title,
      group,
      time: raw.time === null ? null : (asString(raw.time) ?? null),
      detail: raw.detail === null ? null : (asString(raw.detail) ?? null),
      done: typeof raw.done === "boolean" ? raw.done : false,
      kind,
    });
  }
  return {
    updatedAt: asString(value.updatedAt) ?? undefined,
    status: parseStatus(value.status),
    items,
  };
}

export function parseSnapshot(raw: unknown): ParseResult {
  const issues: ValidationIssue[] = [];
  if (!isRecord(raw)) {
    return { ok: false, snapshot: null, issues: [issue("$", "Snapshot must be a JSON object")] };
  }

  const schemaVersion = asInteger(raw.schemaVersion);
  if (schemaVersion !== 1 && schemaVersion !== 2) {
    issues.push(issue("schemaVersion", "schemaVersion must be 1 or 2"));
  }

  const generatedAt = asString(raw.generatedAt);
  if (!generatedAt || Number.isNaN(Date.parse(generatedAt))) {
    issues.push(issue("generatedAt", "generatedAt must be an ISO date-time"));
  }

  const today = parseToday(raw.today, issues);
  const schedule = parseSchedule(raw.schedule, issues);
  const money = parseMoney(raw.money, issues);
  const config = parseConfig(raw.config);

  if (!generatedAt || !today || !schedule || !money) {
    return { ok: false, snapshot: null, issues };
  }

  const snapshot: Snapshot = {
    schemaVersion: schemaVersion === 2 ? 2 : 1,
    generatedAt,
    timezone: "America/Los_Angeles",
    freshness: parseFreshness(raw.freshness),
    today,
    schedule,
    money,
    reminders: parseRemindersSection(raw.reminders),
    work: parseWorkSection(raw.work),
    config,
  };

  return { ok: issues.length === 0, snapshot, issues };
}

export function parseSnapshotJson(text: string): ParseResult {
  try {
    return parseSnapshot(JSON.parse(text) as unknown);
  } catch {
    return { ok: false, snapshot: null, issues: [issue("$", "Snapshot is not valid JSON")] };
  }
}

function calendarField(value: unknown): { calendar?: import("./calendar-snapshot").CalendarSnapshot } {
  const parsed = validateCalendarSnapshot(value);
  return parsed.ok ? { calendar: parsed.value } : {};
}
