export type TabId = "today" | "workouts" | "schedule" | "reminders" | "money" | "settings";

export type ThemePreference = "system" | "light" | "dark";

export type TextSize = "default" | "large" | "xlarge";

export type DefaultTab = "automatic" | TabId;

export type PaceStatus = "on_track" | "watch" | "over";

export type Cadence = "weekly" | "monthly" | "yearly";

export interface Chip {
  label: string;
  value: string;
}

export interface ExerciseCues {
  setup?: string;
  move?: string;
  avoid?: string;
}

export interface Exercise {
  name: string;
  image: string | null;
  lines: string[];
  alt: string | null;
  rest?: string;
  restSeconds?: number;
  /** Optional timed segment length in seconds (holds, timed warm-up/cool-down moves). */
  durationSeconds?: number;
  /** Optional interval timer: work and rest seconds per round, and the number of rounds. */
  intervals?: { work: number; rest: number; rounds: number };
  tempo?: string;
  alternatives: string[];
  cues?: ExerciseCues;
  pictureNote?: string;
}

export interface MoveBlock {
  title: string;
  time?: string;
  moves: Exercise[];
}

export interface Superset {
  title: string;
  rounds: number;
  restSec: number;
  exercises: Exercise[];
}

export interface Workout {
  name: string;
  window: string;
  focus: string;
  chips: Chip[];
  warmup?: string;
  cooldown?: string;
  sourceNote?: string;
  order?: string;
  equipment?: string;
  notes: string[];
  badDay?: string;
  warmupBlock?: MoveBlock;
  cooldownBlock?: MoveBlock;
  finishers: Exercise[];
  supersets: Superset[];
}

export interface CourseraChallenge {
  title: string;
  due?: string;
}

export interface CourseraBlock {
  course: string;
  percent?: number;
  module?: string;
  nextLesson?: string;
  challenges: CourseraChallenge[];
  note?: string;
}

export interface Reminder {
  title: string;
  detail?: string;
  kind?: string;
}

export interface WeatherHour {
  time: string;
  temp: string;
  summary?: string;
}

export interface Weather {
  high?: string;
  low?: string;
  summary?: string;
  hourly?: WeatherHour[];
}

export interface TodaySection {
  calendar?: import("./calendar-snapshot").CalendarSnapshot;
  date: string;
  dayType: string;
  note?: string;
  glance?: string;
  glanceItems?: GlanceItem[];
  coursera?: CourseraBlock;
  reminders: Reminder[];
  weather?: Weather;
  workout: Workout;
}

export interface ScheduleDetailStep {
  text: string;
  minutes?: number;
  done?: boolean;
}

export interface ScheduleDetailSections {
  goal?: string;
  steps?: ScheduleDetailStep[];
  ifAble?: ScheduleDetailStep[];
  note?: string;
}

export interface ScheduleBlock {
  start: string;
  end: string | null;
  label: string;
  title?: string;
  detail?: string;
  detailSections?: ScheduleDetailSections;
  kind?: string;
}

export interface ScheduleDay {
  date: string;
  blocks: ScheduleBlock[];
}

export interface ScheduleSection {
  days: ScheduleDay[];
}

export interface BudgetLine {
  id?: string;
  name: string;
  spent: number;
  budget: number;
}

export interface Account {
  label: string;
  last4: string | null;
  balance: number;
  asOf: string | null;
  group?: string;
}

export interface RecurringBill {
  name: string;
  amount: number;
  cadence: Cadence;
  approx?: boolean;
}

export interface NetWorth {
  value: number;
  delta?: number;
  since?: string;
  trendNote?: string;
}

export interface NetWorthPoint {
  date: string;
  value: number;
  estimated?: boolean;
}

export interface BudgetAllocation {
  budgetCategoryId: string;
  amount: number;
}

export interface Transaction {
  date: string;
  merchant: string;
  category: string;
  accountLast4: string | null;
  amount: number;
  pending: boolean;
  /** Budget row this spending counts toward (matches BudgetLine.id / name). */
  budgetCategoryId?: string;
  /** Present when one transaction is split across budget categories. */
  budgetAllocations?: BudgetAllocation[];
}

export interface UpcomingBill {
  name: string;
  amount: number;
  due: string;
  cadence?: Cadence;
  estimated?: boolean;
}

export interface Holding {
  name: string;
  value: number;
  accountLast4?: string | null;
}

export interface TspHolding {
  balance: number;
  asOf: string;
  name?: string;
  label?: string;
}

export interface MoneyPace {
  status: PaceStatus;
  projected: number;
  label?: string;
  detail?: string;
  previousClose?: string;
}

export interface MoneySection {
  month: string;
  updatedAt?: string;
  spent: number;
  target: number;
  cap: number;
  projected: number;
  paceStatus: PaceStatus;
  paceLabel?: string;
  paceDetail?: string;
  dayOfMonth?: number;
  daysInMonth?: number;
  recurringMonthly?: number;
  lines: BudgetLine[];
  accounts: Account[];
  recurring: RecurringBill[];
  netWorth?: NetWorth;
  history: NetWorthPoint[];
  transactions: Transaction[];
  bills: UpcomingBill[];
  holdings: Holding[];
  tsp?: TspHolding;
  pace?: MoneyPace;
  assets?: number;
  liabilities?: number;
}

export interface Freshness {
  workout?: string;
  schedule?: string;
  money?: string;
  tsp?: string;
  reminders?: string;
  work?: string;
}

export interface AppleReminderItem {
  id: string;
  title: string;
  list: string;
  due?: string | null;
  allDay?: boolean;
  repeat?: string | null;
  completed?: boolean;
  notesExcerpt?: string | null;
  createdAt?: string | null;
  clientId?: string | null;
}

export interface RemindersSection {
  updatedAt?: string;
  status?: "ok" | "stale" | "unavailable";
  shoppingCount?: number;
  items: AppleReminderItem[];
}

export type WorkGroup = "your_tasks" | "track" | "general" | "maybe";

export interface WorkAgendaItem {
  id: string;
  notionPageId?: string | null;
  date?: string | null;
  title: string;
  group: WorkGroup;
  time?: string | null;
  detail?: string | null;
  done?: boolean;
  kind?: "task" | "note";
}

export interface WorkSection {
  updatedAt?: string;
  status?: "ok" | "stale" | "unavailable";
  items: WorkAgendaItem[];
}

export interface HubConfig {
  chatUrl: string;
}

export interface Snapshot {
  schemaVersion: 1 | 2;
  generatedAt: string;
  timezone?: "America/Los_Angeles";
  freshness?: Freshness;
  today: TodaySection;
  schedule: ScheduleSection;
  money: MoneySection;
  reminders?: RemindersSection;
  work?: WorkSection;
  config: HubConfig;
}

export interface ValidationIssue {
  path: string;
  message: string;
}

export interface ParseResult {
  ok: boolean;
  snapshot: Snapshot | null;
  issues: ValidationIssue[];
}

export type BlockPhase = "done" | "current" | "next" | "upcoming";

export interface ClassifiedBlock extends ScheduleBlock {
  phase: BlockPhase;
  timeLabel: string;
}

export type StaleLevel = "fresh" | "aging" | "stale";

export type MoneyView = "overview" | "transactions" | "upcoming" | "accounts";

export type GlanceKind = "workout" | "study" | "calendar" | "bill" | "reminder" | "budget" | "other";

export interface GlanceLink {
  label: string;
  tab: "workouts" | "schedule" | "money" | "reminders";
}

export interface GlanceSegment {
  name: string;
  duration?: string;
}

export interface GlanceDetail {
  title?: string;
  timeWindow?: string;
  segments?: GlanceSegment[];
  equipment?: string;
  course?: string;
  module?: string;
  goal?: string;
  steps?: ScheduleDetailStep[];
  ifAble?: ScheduleDetailStep[];
  events?: { title: string; when: string; notes?: string }[];
  payee?: string;
  amount?: number;
  due?: string;
  accountName?: string;
  status?: string;
  reminders?: { title: string; list?: string; time?: string }[];
  spent?: number;
  target?: number;
  cap?: number;
  overLimit?: { name: string; spent: number; budget: number }[];
  notes?: string;
}

export interface GlanceItem {
  id: string;
  short: string;
  kind: GlanceKind;
  detail: GlanceDetail;
  link?: GlanceLink | null;
}
