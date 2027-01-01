export type TabId = "today" | "workouts" | "schedule" | "money" | "settings";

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
  date: string;
  dayType: string;
  note?: string;
  glance?: string;
  coursera?: CourseraBlock;
  reminders: Reminder[];
  weather?: Weather;
  workout: Workout;
}

export interface ScheduleBlock {
  start: string;
  end: string | null;
  label: string;
  title?: string;
  detail?: string;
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
}

export interface Transaction {
  date: string;
  merchant: string;
  category: string;
  accountLast4: string | null;
  amount: number;
  pending: boolean;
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
