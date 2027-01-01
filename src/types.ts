export type TabId = "today" | "workouts" | "schedule" | "money" | "chat";

export type ThemePreference = "system" | "light" | "dark";

export type PaceStatus = "on_track" | "watch" | "over";

export type Cadence = "weekly" | "monthly" | "yearly";

export interface Chip {
  label: string;
  value: string;
}

export interface Exercise {
  name: string;
  image: string | null;
  lines: string[];
  alt: string | null;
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
  supersets: Superset[];
}

export interface TodaySection {
  date: string;
  dayType: string;
  note?: string;
  workout: Workout;
}

export interface ScheduleBlock {
  start: string;
  end: string | null;
  label: string;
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
}

export interface RecurringBill {
  name: string;
  amount: number;
  cadence: Cadence;
  approx?: boolean;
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
}

export interface HubConfig {
  chatUrl: string;
}

export interface Snapshot {
  schemaVersion: 1;
  generatedAt: string;
  timezone?: "America/Los_Angeles";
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
