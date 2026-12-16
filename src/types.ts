export type AppTab = 'today' | 'routines' | 'focus' | 'calendar' | 'wallet'
export type ThemeMode = 'dark' | 'light'

export type TaskCategory = 'Kerja' | 'Belajar' | 'Kesehatan' | 'Pribadi'
export type TaskPriority = 'Tinggi' | 'Sedang' | 'Rendah'

export type ReminderOffsetMinutes = 0 | 5 | 10 | 15 | 30 | 60
export type ReminderMode = 'alarm' | 'chime' | 'silent'
export type AlarmSoundType = 'classic' | 'gentle' | 'pulse'

export interface ActivityItem {
  id: string
  title: string
  date: string // YYYY-MM-DD
  startTime: string // HH:mm
  endTime: string // HH:mm
  category: TaskCategory
  priority: TaskPriority
  completed: boolean
  completedAt?: string
  notes?: string
  reminderEnabled: boolean
  reminderMinutesBefore: ReminderOffsetMinutes
  reminderMode: ReminderMode
  snoozedUntil?: string // ISO string when snoozed
  createdAt: string
}

export interface ActiveAlarm {
  triggerKey: string
  activity: ActivityItem
  triggeredAt: string
  isSnoozed?: boolean
}

export interface FocusPreset {
  id: string
  label: string
  minutes: number
  isBreak?: boolean
}

export type TransactionType = 'income' | 'expense'
export type TransactionCategory =
  | 'Makan & Minum'
  | 'Transportasi'
  | 'Tagihan'
  | 'Belanja'
  | 'Hiburan'
  | 'Gaji & Bonus'
  | 'Tabungan'
  | 'Lainnya'

export interface TransactionItem {
  id: string
  title: string
  amount: number
  type: TransactionType
  category: TransactionCategory
  date: string // YYYY-MM-DD
  notes?: string
  spendingKind?: 'mandatory' | 'additional' | 'want'
  createdAt: string
}

export interface BudgetSettings {
  weeklyLimit: number
  monthlyLimit: number
  categoryLimits: Partial<Record<TransactionCategory, number>>
}

export interface SavingsGoal {
  id: string
  name: string
  targetAmount: number
  deadline?: string
  createdAt: string
}

export interface SavingsContribution {
  id: string
  goalId: string
  /** Positive values allocate money; negative values return it to available balance. */
  amount: number
  date: string
  createdAt: string
}

export interface WishlistItem {
  id: string
  name: string
  estimatedPrice: number
  priority: PriorityImportance
  reason: string
  kind: 'need' | 'want'
  targetDate?: string
  cooldownUntil?: string
  status: 'planned' | 'purchased'
  purchasedAt?: string
  createdAt: string
}

export type HabitLogStatus = 'done' | 'rest'
export type PriorityImportance = 'high' | 'medium' | 'low'

export interface HabitScheduleRevision {
  effectiveFrom: string // YYYY-MM-DD, local date
  daysOfWeek: number[]
}

export interface HabitItem {
  id: string
  name: string
  description: string
  daysOfWeek: number[] // Current schedule; JavaScript weekday: Sunday=0 ... Saturday=6
  scheduleHistory?: HabitScheduleRevision[]
  reminderEnabled: boolean
  reminderTime: string // HH:mm
  active: boolean
  archivedAt?: string
  createdAt: string
}

export interface HabitLog {
  id: string
  habitId: string
  date: string // YYYY-MM-DD
  status: HabitLogStatus
  completedAt?: string
}

export interface DailyPriority {
  id: string
  date: string // YYYY-MM-DD
  title: string
  importance: PriorityImportance
  estimatedMinutes: number
  completed: boolean
  linkedActivityId?: string
  completedAt?: string
  createdAt: string
}

export interface FocusSession {
  id: string
  label: string
  minutes: number
  date: string // YYYY-MM-DD
  completedAt: string
}

export interface AppSettings {
  dailyBudgetLimit: number
  dailyFocusGoalMinutes: number
  hideBalance: boolean
  soundEnabled: boolean
  defaultReminderMinutes: ReminderOffsetMinutes
  defaultReminderMode: ReminderMode
  alarmSoundType: AlarmSoundType
}
