import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import type {
  ActiveAlarm,
  ActivityItem,
  AppSettings,
  AppTab,
  BudgetSettings,
  SavingsGoal,
  SavingsContribution,
  WishlistItem,
  DailyPriority,
  HabitItem,
  HabitLog,
  HabitLogStatus,
  PriorityImportance,
  FocusPreset,
  FocusSession,
  ReminderMode,
  ReminderOffsetMinutes,
  ThemeMode,
  TransactionCategory,
  TransactionItem,
} from '../types'
import { parseActivityDateTime, subtractMinutes, toDateKey } from '../utils/date'
import { calculateConsistency } from '../utils/appMetrics.js'
import { isHabitScheduledOnDate } from '../utils/discipline.js'
import { getAllocatedSavingsTotal, getAvailableBalance, getSavingsTotals } from '../utils/finance.js'
import { removeAlarmFromQueue } from '../utils/alarmQueue.js'
import { playAlarmBurst, playFocusChime, unlockAudioContext } from '../utils/sound'
import {
  MAX_FOCUS_MINUTES,
  MIN_FOCUS_MINUTES,
  getElapsedFocusMinutes,
  getRemainingFocusSeconds,
} from '../utils/focusTimer.js'
import {
  getNotificationPermissionStatus,
  requestBrowserNotificationPermission,
  sendSystemNotification,
  type BrowserNotificationStatus,
} from '../utils/notifications'
import {
  getInitialBackgroundPushStatus,
  registerBackgroundPush,
  syncBackgroundReminders,
  sendBackgroundPushTest,
  type BackgroundPushStatus,
} from '../utils/push'

const STORAGE_KEY = 'fokustrack-state-v6'
const PREVIOUS_STORAGE_KEY = 'fokustrack-state-v5'
const LEGACY_STORAGE_KEY = 'fokustrack-state-v4'
const EARLIEST_STORAGE_KEY = 'fokustrack-state-v3'
const TRIGGERED_KEY = 'fokustrack-triggered-v4'
const LEGACY_TRIGGERED_KEY = 'fokustrack-triggered-v3'
const THEME_KEY = 'fokustrack-theme'
const INSTALL_DISMISSED_KEY = 'fokustrack-install-dismissed-v3'
const FOCUS_TIMER_STORAGE_KEY = 'fokustrack-focus-timer-v46'
const LEGACY_FOCUS_TIMER_STORAGE_KEY = 'fokustrack-focus-timer-v45'
const MAX_TRANSACTION_AMOUNT = Number.MAX_SAFE_INTEGER
const MAX_ACTIVITIES = 10_000
const MAX_TRANSACTIONS = 50_000
const MAX_FOCUS_SESSIONS = 50_000
const MAX_HABITS = 500
const MAX_HABIT_LOGS = 100_000
const MAX_DAILY_PRIORITIES = 50_000
const MAX_SAVINGS_GOALS = 500
const MAX_SAVINGS_CONTRIBUTIONS = 50_000
const MAX_WISHLIST_ITEMS = 5_000
const MAX_BACKUP_BYTES = 10_000_000
const LOCAL_REMINDER_GRACE_MS = 10 * 60_000

export const FOCUS_PRESETS: FocusPreset[] = [
  { id: 'pomodoro', label: 'Fokus 25m', minutes: 25 },
  { id: 'deep', label: 'Deep 50m', minutes: 50 },
  { id: 'short-break', label: 'Rehat 5m', minutes: 5, isBreak: true },
  { id: 'long-break', label: 'Rehat 15m', minutes: 15, isBreak: true },
]

interface PersistedData {
  schemaVersion: 6
  streakResetAt?: string
  activities: ActivityItem[]
  transactions: TransactionItem[]
  focusSessions: FocusSession[]
  habits: HabitItem[]
  habitLogs: HabitLog[]
  dailyPriorities: DailyPriority[]
  budgetSettings: BudgetSettings
  savingsGoals: SavingsGoal[]
  savingsContributions: SavingsContribution[]
  wishlistItems: WishlistItem[]
  settings: AppSettings
}

interface LoadedFocusTimer {
  preset: FocusPreset
  secondsLeft: number
  isRunning: boolean
  endAt: number | null
  sessionLabel: string
  pendingCompletion: boolean
  pendingCompletionAt: number | null
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>
}

const defaultSettings: AppSettings = {
  dailyBudgetLimit: 150000,
  dailyFocusGoalMinutes: 60,
  hideBalance: false,
  soundEnabled: true,
  defaultReminderMinutes: 10,
  defaultReminderMode: 'alarm',
  alarmSoundType: 'classic',
}

function getEmptyData(): PersistedData {
  return {
    schemaVersion: 6,
    activities: [],
    transactions: [],
    focusSessions: [],
    habits: [],
    habitLogs: [],
    dailyPriorities: [],
    budgetSettings: { weeklyLimit: 0, monthlyLimit: 0, categoryLimits: {} },
    savingsGoals: [],
    savingsContributions: [],
    wishlistItems: [],
    settings: { ...defaultSettings },
  }
}

function isValidDateKey(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

function isValidTime(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{2}:\d{2}$/.test(value)) return false
  const [hours, minutes] = value.split(':').map(Number)
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59
}

function normalizeActivity(value: Partial<ActivityItem> | null | undefined, idx: number): ActivityItem {
  const raw: Partial<ActivityItem> = value && typeof value === 'object' ? value : {}
  const validOffsets: ReminderOffsetMinutes[] = [0, 5, 10, 15, 30, 60]
  const offset = validOffsets.includes(raw.reminderMinutesBefore as ReminderOffsetMinutes)
    ? (raw.reminderMinutesBefore as ReminderOffsetMinutes)
    : 10
  const validModes: ReminderMode[] = ['alarm', 'chime', 'silent']
  const mode = validModes.includes(raw.reminderMode as ReminderMode)
    ? (raw.reminderMode as ReminderMode)
    : 'alarm'
  const categories = ['Kerja', 'Belajar', 'Kesehatan', 'Pribadi'] as const
  const priorities = ['Tinggi', 'Sedang', 'Rendah'] as const
  const rawStart = isValidTime(raw.startTime) && raw.startTime < '23:59' ? raw.startTime : '09:00'
  const startTime = rawStart
  const [startHour, startMinute] = startTime.split(':').map(Number)
  const defaultEndMinutes = Math.min(23 * 60 + 59, startHour * 60 + startMinute + 60)
  const defaultEndTime = `${String(Math.floor(defaultEndMinutes / 60)).padStart(2, '0')}:${String(defaultEndMinutes % 60).padStart(2, '0')}`
  const endTime = isValidTime(raw.endTime) && raw.endTime > startTime ? raw.endTime : defaultEndTime
  const createdAt = typeof raw.createdAt === 'string' && Number.isFinite(Date.parse(raw.createdAt))
    ? raw.createdAt
    : new Date().toISOString()
  // v3 stored only the completed flag. Reconstruct a stable completion timestamp
  // from the scheduled end so existing completed tasks still contribute to streaks.
  const completedAt = typeof raw.completedAt === 'string' && Number.isFinite(Date.parse(raw.completedAt))
    ? raw.completedAt
    : raw.completed === true
      ? parseActivityDateTime(isValidDateKey(raw.date) ? raw.date : toDateKey(), endTime).toISOString()
      : undefined

  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.slice(0, 120) : `act-${Date.now()}-${idx}`,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim().slice(0, 120) : 'Kegiatan',
    date: isValidDateKey(raw.date) ? raw.date : toDateKey(),
    startTime,
    endTime,
    category: categories.includes(raw.category as (typeof categories)[number])
      ? (raw.category as ActivityItem['category'])
      : 'Kerja',
    priority: priorities.includes(raw.priority as (typeof priorities)[number])
      ? (raw.priority as ActivityItem['priority'])
      : 'Sedang',
    completed: typeof raw.completed === 'boolean' ? raw.completed : false,
    completedAt,
    notes: typeof raw.notes === 'string' ? raw.notes.slice(0, 500) : undefined,
    reminderEnabled: typeof raw.reminderEnabled === 'boolean' ? raw.reminderEnabled : true,
    reminderMinutesBefore: offset,
    reminderMode: mode,
    snoozedUntil: typeof raw.snoozedUntil === 'string' && Number.isFinite(Date.parse(raw.snoozedUntil))
      ? raw.snoozedUntil
      : undefined,
    createdAt,
  }
}

const transactionCategories: TransactionCategory[] = [
  'Makan & Minum', 'Transportasi', 'Tagihan', 'Belanja', 'Hiburan',
  'Gaji & Bonus', 'Tabungan', 'Lainnya',
]
const incomeCategories: TransactionCategory[] = ['Gaji & Bonus', 'Tabungan', 'Lainnya']
const expenseCategories: TransactionCategory[] = [
  'Makan & Minum', 'Transportasi', 'Tagihan', 'Belanja', 'Hiburan', 'Lainnya',
]

function isTransactionCategoryAllowed(type: TransactionItem['type'], category: TransactionCategory): boolean {
  return (type === 'income' ? incomeCategories : expenseCategories).includes(category)
}

function isValidTransaction(value: unknown): value is TransactionItem {
  if (!value || typeof value !== 'object') return false
  const tx = value as Partial<TransactionItem>
  return Boolean(
    typeof tx.id === 'string' && tx.id.trim().length > 0 && tx.id.length <= 120 &&
    typeof tx.title === 'string' && tx.title.trim().length > 0 && tx.title.length <= 120 &&
    typeof tx.amount === 'number' && Number.isSafeInteger(tx.amount) && tx.amount > 0 && tx.amount <= MAX_TRANSACTION_AMOUNT &&
    (tx.type === 'income' || tx.type === 'expense') &&
    transactionCategories.includes(tx.category as TransactionCategory) &&
    isTransactionCategoryAllowed(tx.type as TransactionItem['type'], tx.category as TransactionCategory) &&
    isValidDateKey(tx.date) && typeof tx.createdAt === 'string' && Number.isFinite(Date.parse(tx.createdAt)) &&
    (tx.notes === undefined || (typeof tx.notes === 'string' && tx.notes.length <= 500)) &&
    (tx.spendingKind === undefined || tx.spendingKind === 'mandatory' || tx.spendingKind === 'additional' || tx.spendingKind === 'want')
  )
}

function isValidFocusSession(value: unknown): value is FocusSession {
  if (!value || typeof value !== 'object') return false
  const session = value as Partial<FocusSession>
  return Boolean(
    typeof session.id === 'string' && session.id.trim().length > 0 && session.id.length <= 160 &&
    typeof session.label === 'string' && session.label.length <= 120 &&
    typeof session.minutes === 'number' && Number.isInteger(session.minutes) && session.minutes > 0 && session.minutes <= MAX_FOCUS_MINUTES &&
    isValidDateKey(session.date) && typeof session.completedAt === 'string' &&
    Number.isFinite(Date.parse(session.completedAt))
  )
}

function normalizeSettings(raw?: Partial<AppSettings>): AppSettings {
  const offsets: ReminderOffsetMinutes[] = [0, 5, 10, 15, 30, 60]
  const modes: ReminderMode[] = ['alarm', 'chime', 'silent']
  const sounds = ['classic', 'gentle', 'pulse'] as const
  return {
    dailyBudgetLimit: typeof raw?.dailyBudgetLimit === 'number' && Number.isFinite(raw.dailyBudgetLimit)
      ? Math.min(MAX_TRANSACTION_AMOUNT, Math.max(0, Math.floor(raw.dailyBudgetLimit)))
      : defaultSettings.dailyBudgetLimit,
    dailyFocusGoalMinutes: typeof raw?.dailyFocusGoalMinutes === 'number' && Number.isFinite(raw.dailyFocusGoalMinutes)
      ? Math.min(720, Math.max(10, Math.floor(raw.dailyFocusGoalMinutes)))
      : defaultSettings.dailyFocusGoalMinutes,
    hideBalance: typeof raw?.hideBalance === 'boolean' ? raw.hideBalance : defaultSettings.hideBalance,
    soundEnabled: typeof raw?.soundEnabled === 'boolean' ? raw.soundEnabled : defaultSettings.soundEnabled,
    defaultReminderMinutes: offsets.includes(raw?.defaultReminderMinutes as ReminderOffsetMinutes)
      ? (raw?.defaultReminderMinutes as ReminderOffsetMinutes)
      : defaultSettings.defaultReminderMinutes,
    defaultReminderMode: modes.includes(raw?.defaultReminderMode as ReminderMode)
      ? (raw?.defaultReminderMode as ReminderMode)
      : defaultSettings.defaultReminderMode,
    alarmSoundType: sounds.includes(raw?.alarmSoundType as (typeof sounds)[number])
      ? (raw?.alarmSoundType as AppSettings['alarmSoundType'])
      : defaultSettings.alarmSoundType,
  }
}

function sortActivities(items: ActivityItem[]): ActivityItem[] {
  return [...items].sort(
    (a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime)
  )
}

function withUniqueIds<T extends { id: string }>(items: T[], prefix: string): T[] {
  const seen = new Set<string>()
  return items.map((item, index) => {
    let id = item.id
    if (!id || seen.has(id)) id = `${prefix}-${Date.now()}-${index}`
    while (seen.has(id)) id = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
    seen.add(id)
    return id === item.id ? item : { ...item, id }
  })
}

function normalizeHabit(value: unknown, idx: number): HabitItem | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Partial<HabitItem>
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 80) : ''
  if (!name) return null
  const daysOfWeek = Array.isArray(raw.daysOfWeek)
    ? Array.from(new Set(raw.daysOfWeek.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6))).sort((a, b) => a - b)
    : []
  const createdAt = typeof raw.createdAt === 'string' && Number.isFinite(Date.parse(raw.createdAt))
    ? raw.createdAt : new Date().toISOString()
  const initialScheduleDate = toDateKey(new Date(createdAt))
  const scheduleHistory = Array.isArray(raw.scheduleHistory)
    ? raw.scheduleHistory.map((revision) => {
        if (!revision || typeof revision !== 'object') return null
        const effectiveFrom = (revision as { effectiveFrom?: unknown }).effectiveFrom
        const revisionDays = (revision as { daysOfWeek?: unknown }).daysOfWeek
        if (!isValidDateKey(effectiveFrom) || !Array.isArray(revisionDays)) return null
        const safeDays = Array.from(new Set(revisionDays.filter((day): day is number => Number.isInteger(day) && day >= 0 && day <= 6))).sort((a, b) => a - b)
        return safeDays.length ? { effectiveFrom, daysOfWeek: safeDays } : null
      }).filter((revision): revision is { effectiveFrom: string; daysOfWeek: number[] } => revision !== null)
    : []
  if (!scheduleHistory.length) {
    if (daysOfWeek.length) scheduleHistory.push({ effectiveFrom: initialScheduleDate, daysOfWeek })
  } else {
    scheduleHistory.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
    if (scheduleHistory[0].effectiveFrom > initialScheduleDate && daysOfWeek.length) {
      scheduleHistory.unshift({ effectiveFrom: initialScheduleDate, daysOfWeek })
    }
  }
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.slice(0, 120) : `habit-recovered-${Date.now()}-${idx}`,
    name,
    description: typeof raw.description === 'string' ? raw.description.slice(0, 400) : '',
    daysOfWeek,
    scheduleHistory,
    reminderEnabled: raw.reminderEnabled === true,
    reminderTime: isValidTime(raw.reminderTime) ? raw.reminderTime : '19:00',
    active: raw.active !== false && typeof raw.archivedAt !== 'string',
    archivedAt: typeof raw.archivedAt === 'string' && Number.isFinite(Date.parse(raw.archivedAt)) ? raw.archivedAt : undefined,
    createdAt,
  }
}

function normalizeHabitLog(value: unknown, idx: number): HabitLog | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Partial<HabitLog>
  if (typeof raw.habitId !== 'string' || !raw.habitId.trim() || !isValidDateKey(raw.date) || (raw.status !== 'done' && raw.status !== 'rest')) return null
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.slice(0, 120) : `habit-log-${Date.now()}-${idx}`,
    habitId: raw.habitId.slice(0, 120),
    date: raw.date,
    status: raw.status,
    completedAt: typeof raw.completedAt === 'string' && Number.isFinite(Date.parse(raw.completedAt)) ? raw.completedAt : undefined,
  }
}

function normalizeDailyPriority(value: unknown, idx: number): DailyPriority | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Partial<DailyPriority>
  const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 120) : ''
  if (!title || !isValidDateKey(raw.date)) return null
  const importance: PriorityImportance = raw.importance === 'high' || raw.importance === 'low' ? raw.importance : 'medium'
  const estimate = typeof raw.estimatedMinutes === 'number' && Number.isFinite(raw.estimatedMinutes)
    ? Math.min(720, Math.max(5, Math.floor(raw.estimatedMinutes))) : 30
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.slice(0, 120) : `priority-recovered-${Date.now()}-${idx}`,
    date: raw.date,
    title,
    importance,
    estimatedMinutes: estimate,
    completed: raw.completed === true,
    linkedActivityId: typeof raw.linkedActivityId === 'string' ? raw.linkedActivityId.slice(0, 120) : undefined,
    completedAt: typeof raw.completedAt === 'string' && Number.isFinite(Date.parse(raw.completedAt)) ? raw.completedAt : undefined,
    createdAt: typeof raw.createdAt === 'string' && Number.isFinite(Date.parse(raw.createdAt)) ? raw.createdAt : new Date().toISOString(),
  }
}

function normalizeBudgetSettings(raw?: Partial<BudgetSettings>): BudgetSettings {
  const safeLimit = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? Math.min(MAX_TRANSACTION_AMOUNT, value) : 0
  const categories: TransactionCategory[] = ['Makan & Minum', 'Transportasi', 'Tagihan', 'Belanja', 'Hiburan', 'Gaji & Bonus', 'Tabungan', 'Lainnya']
  const categoryLimits: BudgetSettings['categoryLimits'] = {}
  if (raw?.categoryLimits && typeof raw.categoryLimits === 'object') {
    for (const category of categories) {
      const value = raw.categoryLimits[category]
      if (value !== undefined && safeLimit(value) > 0) categoryLimits[category] = safeLimit(value)
    }
  }
  return { weeklyLimit: safeLimit(raw?.weeklyLimit), monthlyLimit: safeLimit(raw?.monthlyLimit), categoryLimits }
}

function normalizeSavingsGoal(value: unknown, idx: number): SavingsGoal | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Partial<SavingsGoal>
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 100) : ''
  if (!name || !Number.isSafeInteger(raw.targetAmount) || (raw.targetAmount ?? 0) <= 0) return null
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.slice(0, 120) : `goal-recovered-${Date.now()}-${idx}`,
    name,
    targetAmount: raw.targetAmount as number,
    deadline: isValidDateKey(raw.deadline) ? raw.deadline : undefined,
    createdAt: typeof raw.createdAt === 'string' && Number.isFinite(Date.parse(raw.createdAt)) ? raw.createdAt : new Date().toISOString(),
  }
}

function normalizeSavingsContribution(value: unknown, idx: number): SavingsContribution | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Partial<SavingsContribution>
  // Negative entries represent money returned from a goal to available balance.
  if (typeof raw.goalId !== 'string' || !raw.goalId.trim() || !Number.isSafeInteger(raw.amount) || (raw.amount ?? 0) === 0 || !isValidDateKey(raw.date)) return null
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.slice(0, 120) : `saving-recovered-${Date.now()}-${idx}`,
    goalId: raw.goalId.slice(0, 120), amount: raw.amount as number, date: raw.date,
    createdAt: typeof raw.createdAt === 'string' && Number.isFinite(Date.parse(raw.createdAt)) ? raw.createdAt : new Date().toISOString(),
  }
}

function normalizeWishlistItem(value: unknown, idx: number): WishlistItem | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const raw = value as Partial<WishlistItem>
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 100) : ''
  if (!name || !Number.isSafeInteger(raw.estimatedPrice) || (raw.estimatedPrice ?? 0) <= 0) return null
  const priority = raw.priority === 'high' || raw.priority === 'low' ? raw.priority : 'medium'
  const kind = raw.kind === 'want' ? 'want' : 'need'
  const createdAt = typeof raw.createdAt === 'string' && Number.isFinite(Date.parse(raw.createdAt)) ? raw.createdAt : new Date().toISOString()
  const cooldownUntil = typeof raw.cooldownUntil === 'string' && Number.isFinite(Date.parse(raw.cooldownUntil))
    ? raw.cooldownUntil : kind === 'want' ? new Date(Date.parse(createdAt) + 72 * 60 * 60 * 1000).toISOString() : undefined
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.slice(0, 120) : `wish-recovered-${Date.now()}-${idx}`,
    name, estimatedPrice: raw.estimatedPrice as number, priority,
    reason: typeof raw.reason === 'string' ? raw.reason.slice(0, 400) : '', kind,
    targetDate: isValidDateKey(raw.targetDate) ? raw.targetDate : undefined,
    cooldownUntil,
    status: raw.status === 'purchased' ? 'purchased' : 'planned',
    purchasedAt: typeof raw.purchasedAt === 'string' && Number.isFinite(Date.parse(raw.purchasedAt)) ? raw.purchasedAt : undefined,
    createdAt,
  }
}

function normalizePersistedData(parsed: Partial<PersistedData> | null | undefined): PersistedData | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null
  const version = (parsed as { schemaVersion?: unknown }).schemaVersion
  if (version !== undefined && (typeof version !== 'number' || !Number.isInteger(version) || version < 3 || version > 6)) return null
  if (!Array.isArray(parsed.activities) || !Array.isArray(parsed.transactions)) return null
  if (parsed.focusSessions !== undefined && !Array.isArray(parsed.focusSessions)) return null
  if (parsed.habits !== undefined && !Array.isArray(parsed.habits)) return null
  if (parsed.habitLogs !== undefined && !Array.isArray(parsed.habitLogs)) return null
  if (parsed.dailyPriorities !== undefined && !Array.isArray(parsed.dailyPriorities)) return null
  if (parsed.savingsGoals !== undefined && !Array.isArray(parsed.savingsGoals)) return null
  if (parsed.savingsContributions !== undefined && !Array.isArray(parsed.savingsContributions)) return null
  if (parsed.wishlistItems !== undefined && !Array.isArray(parsed.wishlistItems)) return null
  if (parsed.activities.length > MAX_ACTIVITIES || parsed.transactions.length > MAX_TRANSACTIONS) return null
  if (Array.isArray(parsed.focusSessions) && parsed.focusSessions.length > MAX_FOCUS_SESSIONS) return null
  if (Array.isArray(parsed.habits) && parsed.habits.length > MAX_HABITS) return null
  if (Array.isArray(parsed.habitLogs) && parsed.habitLogs.length > MAX_HABIT_LOGS) return null
  if (Array.isArray(parsed.dailyPriorities) && parsed.dailyPriorities.length > MAX_DAILY_PRIORITIES) return null
  if (Array.isArray(parsed.savingsGoals) && parsed.savingsGoals.length > MAX_SAVINGS_GOALS) return null
  if (Array.isArray(parsed.savingsContributions) && parsed.savingsContributions.length > MAX_SAVINGS_CONTRIBUTIONS) return null
  if (Array.isArray(parsed.wishlistItems) && parsed.wishlistItems.length > MAX_WISHLIST_ITEMS) return null

  const activities = withUniqueIds(
    sortActivities(parsed.activities.map((activity, index) => normalizeActivity(activity, index))),
    'act-recovered',
  )
  const transactions = withUniqueIds(parsed.transactions.filter(isValidTransaction), 'tx-recovered')
  const focusSessions = withUniqueIds(
    (Array.isArray(parsed.focusSessions) ? parsed.focusSessions : []).filter(isValidFocusSession),
    'foc-recovered',
  )
  const habits = withUniqueIds(
    (Array.isArray(parsed.habits) ? parsed.habits : []).map(normalizeHabit).filter((item): item is HabitItem => item !== null),
    'habit-recovered',
  )
  const habitLogs = withUniqueIds(
    (Array.isArray(parsed.habitLogs) ? parsed.habitLogs : []).map(normalizeHabitLog).filter((item): item is HabitLog => item !== null),
    'habit-log-recovered',
  )
  const dailyPriorities = withUniqueIds(
    (Array.isArray(parsed.dailyPriorities) ? parsed.dailyPriorities : []).map(normalizeDailyPriority).filter((item): item is DailyPriority => item !== null),
    'priority-recovered',
  )
  const savingsGoals = withUniqueIds(
    (Array.isArray(parsed.savingsGoals) ? parsed.savingsGoals : []).map(normalizeSavingsGoal).filter((item): item is SavingsGoal => item !== null),
    'goal-recovered',
  )
  const validGoalIds = new Set(savingsGoals.map((goal) => goal.id))
  const rawSavingsContributions = (Array.isArray(parsed.savingsContributions) ? parsed.savingsContributions : []).map(normalizeSavingsContribution)
  if (rawSavingsContributions.some((item) => item === null || !validGoalIds.has(item.goalId))) return null
  const savingsContributions = withUniqueIds(
    rawSavingsContributions.filter((item): item is SavingsContribution => item !== null),
    'saving-recovered',
  )
  const netSavingsByGoal = new Map<string, number>()
  for (const contribution of savingsContributions) {
    netSavingsByGoal.set(contribution.goalId, (netSavingsByGoal.get(contribution.goalId) || 0) + contribution.amount)
  }
  if (Array.from(netSavingsByGoal.values()).some((amount) => !Number.isSafeInteger(amount) || amount < 0)) return null
  const wishlistItems = withUniqueIds(
    (Array.isArray(parsed.wishlistItems) ? parsed.wishlistItems : []).map(normalizeWishlistItem).filter((item): item is WishlistItem => item !== null),
    'wish-recovered',
  )

  return {
    schemaVersion: 6,
    streakResetAt: typeof parsed.streakResetAt === 'string' && Number.isFinite(Date.parse(parsed.streakResetAt))
      ? parsed.streakResetAt
      : undefined,
    activities,
    transactions,
    focusSessions,
    habits,
    habitLogs,
    dailyPriorities,
    budgetSettings: normalizeBudgetSettings(parsed.budgetSettings),
    savingsGoals,
    savingsContributions,
    wishlistItems,
    settings: normalizeSettings(parsed.settings),
  }
}

let initialDataRecoveryWarning = false
let initialFutureSchemaDetected = false
let initialTimerRecoveryWarning = false

function loadInitialData(): PersistedData {
  // Prefer the latest snapshot, but recover from the legacy key if the current one is corrupt.
  let encounteredCorruptSnapshot = false
  for (const key of [STORAGE_KEY, PREVIOUS_STORAGE_KEY, LEGACY_STORAGE_KEY, EARLIEST_STORAGE_KEY]) {
    try {
      const raw = localStorage.getItem(key)
      if (!raw) continue
      let parsed: Partial<PersistedData>
      try {
        parsed = JSON.parse(raw) as Partial<PersistedData>
      } catch {
        encounteredCorruptSnapshot = true
        continue
      }
      const parsedVersion = (parsed as { schemaVersion?: unknown }).schemaVersion
      if (typeof parsedVersion === 'number' && Number.isInteger(parsedVersion) && parsedVersion > 6) {
        // Never fall back to an older snapshot or write over data created by a newer app.
        initialFutureSchemaDetected = true
        initialDataRecoveryWarning = true
        return getEmptyData()
      }
      const normalized = normalizePersistedData(parsed)
      if (!normalized) {
        encounteredCorruptSnapshot = true
        continue
      }
      // Reassert the validated array shapes here so strict TypeScript can narrow
      // the parsed JSON properties independently of normalizePersistedData().
      if (!Array.isArray(parsed.activities) || !Array.isArray(parsed.transactions)) {
        encounteredCorruptSnapshot = true
        continue
      }
      if (
        parsed.transactions.length !== normalized.transactions.length ||
        (Array.isArray(parsed.focusSessions) && parsed.focusSessions.length !== normalized.focusSessions.length) ||
        (Array.isArray(parsed.habits) && parsed.habits.length !== normalized.habits.length) ||
        (Array.isArray(parsed.habitLogs) && parsed.habitLogs.length !== normalized.habitLogs.length) ||
        (Array.isArray(parsed.dailyPriorities) && parsed.dailyPriorities.length !== normalized.dailyPriorities.length) ||
        (Array.isArray(parsed.savingsGoals) && parsed.savingsGoals.length !== normalized.savingsGoals.length) ||
        (Array.isArray(parsed.savingsContributions) && parsed.savingsContributions.length !== normalized.savingsContributions.length) ||
        (Array.isArray(parsed.wishlistItems) && parsed.wishlistItems.length !== normalized.wishlistItems.length) ||
        parsed.activities.some((activity) => !activity || typeof activity !== 'object' || Array.isArray(activity))
      ) {
        encounteredCorruptSnapshot = true
      }
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(normalized))
      } catch {
        // Continue with the in-memory snapshot; the UI surfaces persistence failures.
      }
      initialDataRecoveryWarning = initialDataRecoveryWarning || encounteredCorruptSnapshot
      return normalized
    } catch {
      encounteredCorruptSnapshot = true
      // Try the previous snapshot before starting with empty data.
    }
  }
  initialDataRecoveryWarning = initialDataRecoveryWarning || encounteredCorruptSnapshot
  return getEmptyData()
}

function loadTriggeredSet(): Set<string> {
  try {
    const raw = localStorage.getItem(TRIGGERED_KEY) ?? localStorage.getItem(LEGACY_TRIGGERED_KEY)
    if (!raw) return new Set()
    const arr = JSON.parse(raw)
    return Array.isArray(arr) ? new Set(arr.slice(-200)) : new Set()
  } catch {
    return new Set()
  }
}

function getInitialTheme(): ThemeMode {
  try {
    const saved = localStorage.getItem(THEME_KEY)
    return saved === 'light' || saved === 'dark' ? saved : 'dark'
  } catch {
    return 'dark'
  }
}

function getDefaultFocusTimer(): LoadedFocusTimer {
  return {
    preset: FOCUS_PRESETS[0],
    secondsLeft: FOCUS_PRESETS[0].minutes * 60,
    isRunning: false,
    endAt: null,
    sessionLabel: 'Sesi Fokus Mendalam',
    pendingCompletion: false,
    pendingCompletionAt: null,
  }
}

function loadInitialFocusTimer(): LoadedFocusTimer {
  const fallback = getDefaultFocusTimer()
  initialTimerRecoveryWarning = false
  try {
    // Read the previous timer key once so an in-progress v4.5 session survives this maintenance update.
    const raw = localStorage.getItem(FOCUS_TIMER_STORAGE_KEY) ?? localStorage.getItem(LEGACY_FOCUS_TIMER_STORAGE_KEY)
    if (!raw) return fallback

    const parsed = JSON.parse(raw) as {
      preset?: Partial<FocusPreset>
      secondsLeft?: number
      isRunning?: boolean
      endAt?: number | null
      sessionLabel?: string
      pendingCompletion?: boolean
      pendingCompletionAt?: number | null
    }
    const minutes = Number(parsed.preset?.minutes)
    if (!Number.isInteger(minutes) || minutes < MIN_FOCUS_MINUTES || minutes > MAX_FOCUS_MINUTES) {
      initialTimerRecoveryWarning = true
      return fallback
    }

    const preset: FocusPreset = {
      id: typeof parsed.preset?.id === 'string' && parsed.preset.id.trim()
        ? parsed.preset.id.slice(0, 80)
        : `custom-${minutes}`,
      label: typeof parsed.preset?.label === 'string' && parsed.preset.label.trim()
        ? parsed.preset.label.slice(0, 80)
        : `${minutes} menit`,
      minutes,
      isBreak: parsed.preset?.isBreak === true,
    }
    const endAt = typeof parsed.endAt === 'number' && Number.isFinite(parsed.endAt) && Math.abs(parsed.endAt) <= 8_640_000_000_000_000
      ? parsed.endAt
      : null
    const wasRunning = parsed.isRunning === true && endAt !== null
    const remainingFromDeadline = wasRunning
      ? Math.min(preset.minutes * 60, getRemainingFocusSeconds(endAt ?? Date.now()))
      : null
    const savedCompletionAt = typeof parsed.pendingCompletionAt === 'number' && Number.isFinite(parsed.pendingCompletionAt)
      ? parsed.pendingCompletionAt
      : endAt
    const pendingCompletion = parsed.pendingCompletion === true || (wasRunning && remainingFromDeadline === 0)
    const savedSeconds = typeof parsed.secondsLeft === 'number' && Number.isFinite(parsed.secondsLeft)
      ? Math.floor(parsed.secondsLeft)
      : preset.minutes * 60
    const secondsLeft = wasRunning
      ? (remainingFromDeadline ?? 0)
      : Math.min(preset.minutes * 60, Math.max(0, savedSeconds))

    return {
      preset,
      secondsLeft,
      isRunning: wasRunning && !pendingCompletion,
      endAt: wasRunning ? endAt : null,
      sessionLabel: typeof parsed.sessionLabel === 'string' && parsed.sessionLabel.trim()
        ? parsed.sessionLabel.trim().slice(0, 120)
        : 'Sesi Fokus Mendalam',
      pendingCompletion,
      pendingCompletionAt: pendingCompletion ? savedCompletionAt : null,
    }
  } catch {
    initialTimerRecoveryWarning = true
    return fallback
  }
}

interface AppContextValue {
  theme: ThemeMode
  toggleTheme: () => void
  todayKey: string
  activities: ActivityItem[]
  addActivity: (item: Omit<ActivityItem, 'id' | 'createdAt'>) => void
  updateActivity: (id: string, patch: Partial<ActivityItem>) => void
  toggleActivity: (id: string) => void
  deleteActivity: (id: string) => void
  transactions: TransactionItem[]
  addTransaction: (item: Omit<TransactionItem, 'id' | 'createdAt'>) => void
  deleteTransaction: (id: string) => void
  updateTransaction: (id: string, patch: Partial<TransactionItem>) => void
  budgetSettings: BudgetSettings
  updateBudgetSettings: (patch: Partial<BudgetSettings>) => void
  savingsGoals: SavingsGoal[]
  savingsContributions: SavingsContribution[]
  availableBalance: number
  totalAllocatedSavings: number
  addSavingsGoal: (item: Omit<SavingsGoal, 'id' | 'createdAt'>) => void
  updateSavingsGoal: (id: string, patch: Partial<SavingsGoal>) => void
  deleteSavingsGoal: (id: string) => void
  allocateSavings: (goalId: string, amount: number) => boolean
  withdrawSavings: (goalId: string, amount: number) => boolean
  wishlistItems: WishlistItem[]
  addWishlistItem: (item: Omit<WishlistItem, 'id' | 'createdAt' | 'status' | 'cooldownUntil'>) => void
  updateWishlistItem: (id: string, patch: Partial<WishlistItem>) => void
  deleteWishlistItem: (id: string) => void
  markWishlistPurchased: (id: string, allowEarly?: boolean) => boolean
  habits: HabitItem[]
  habitLogs: HabitLog[]
  dailyPriorities: DailyPriority[]
  addHabit: (item: Omit<HabitItem, 'id' | 'createdAt' | 'active'>) => void
  updateHabit: (id: string, patch: Partial<HabitItem>) => void
  archiveHabit: (id: string) => void
  setHabitLog: (habitId: string, date: string, status: HabitLogStatus | null) => void
  addDailyPriority: (item: Omit<DailyPriority, 'id' | 'createdAt' | 'completed' | 'completedAt'>) => boolean
  toggleDailyPriority: (id: string) => void
  deleteDailyPriority: (id: string) => void
  focusSessions: FocusSession[]
  addFocusSession: (label: string, minutes: number, completedAt?: string, stableId?: string) => void
  settings: AppSettings
  updateSettings: (patch: Partial<AppSettings>) => void
  streakCount: number
  hasStartedConsistency: boolean
  todayFocusMinutes: number
  todayGoalProgress: number
  totalBalance: number
  monthIncome: number
  monthExpense: number
  todayExpense: number
  remainingDailyBudget: number
  // Focus Timer (global across tabs)
  selectedPreset: FocusPreset
  secondsLeft: number
  isRunning: boolean
  sessionLabel: string
  setSessionLabel: (label: string) => void
  storageError: boolean
  justFinished: boolean
  selectPreset: (preset: FocusPreset) => void
  startPauseTimer: () => void
  resetTimer: () => void
  completeTimerNow: () => void
  startFocusForActivity: (title: string, onNavigate?: (tab: AppTab) => void) => void
  // Reminders & Alarms
  notificationPermission: BrowserNotificationStatus
  requestNotifications: () => Promise<BrowserNotificationStatus>
  backgroundPushStatus: BackgroundPushStatus
  backgroundReminderSyncStatus: 'idle' | 'syncing' | 'synced' | 'error'
  lastReminderSyncAt: string | null
  activeAlarm: ActiveAlarm | null
  snoozeActiveAlarm: (minutes?: number) => void
  dismissActiveAlarm: (markCompleted?: boolean) => void
  triggerTestAlarm: () => void
  upcomingRemindersCount: number
  // PWA Home Screen Install
  canInstallPwa: boolean
  isStandalonePwa: boolean
  installBannerDismissed: boolean
  dismissInstallBanner: () => void
  promptInstallPwa: () => Promise<boolean>
  // Backup & Reset
  exportBackupJson: () => string
  importBackupJson: (jsonString: string) => boolean
  resetStreakOnly: () => void
  resetAllData: () => void
  loadSampleData: () => void
}

const AppContext = createContext<AppContextValue | null>(null)

export function AppProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<ThemeMode>(getInitialTheme)
  const [data, setData] = useState<PersistedData>(loadInitialData)
  const [todayKey, setTodayKey] = useState<string>(() => toDateKey())
  const [clockNowMs, setClockNowMs] = useState<number>(() => Date.now())

  // Focus Timer State: restore an in-progress timer after a refresh or app restart.
  const [initialTimer] = useState<LoadedFocusTimer>(loadInitialFocusTimer)
  const [selectedPreset, setSelectedPreset] = useState<FocusPreset>(initialTimer.preset)
  const [secondsLeft, setSecondsLeft] = useState<number>(initialTimer.secondsLeft)
  const [isRunning, setIsRunning] = useState<boolean>(initialTimer.isRunning)
  const [sessionLabel, setSessionLabel] = useState<string>(initialTimer.sessionLabel)
  const [justFinished, setJustFinished] = useState<boolean>(initialTimer.pendingCompletion)
  const [recoveryPending, setRecoveryPending] = useState<boolean>(initialTimer.pendingCompletion)
  const [dataStorageError, setDataStorageError] = useState(false)
  const [timerStorageError, setTimerStorageError] = useState(false)
  const [dataRecoveryWarning] = useState(initialDataRecoveryWarning)
  const [timerRecoveryWarning] = useState(initialTimerRecoveryWarning)
  const storageError = dataStorageError || timerStorageError || dataRecoveryWarning || timerRecoveryWarning
  const completedRef = useRef<boolean>(initialTimer.pendingCompletion)
  const endTimeRef = useRef<number | null>(initialTimer.endAt)
  const recoveredExpiredTimerRef = useRef<boolean>(false)
  const pendingRecoverySessionIdRef = useRef<string | null>(null)

  // Reminder & Alarm State
  const [notificationPermission, setNotificationPermission] = useState<BrowserNotificationStatus>(
    () => getNotificationPermissionStatus()
  )
  const [backgroundPushStatus, setBackgroundPushStatus] = useState<BackgroundPushStatus>(
    () => getInitialBackgroundPushStatus()
  )
  const [backgroundReminderSyncStatus, setBackgroundReminderSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>('idle')
  const [lastReminderSyncAt, setLastReminderSyncAt] = useState<string | null>(null)
  const [alarmQueue, setAlarmQueue] = useState<ActiveAlarm[]>([])
  const activeAlarm = alarmQueue[0] ?? null
  const triggeredKeysRef = useRef<Set<string>>(loadTriggeredSet())
  const habitReminderFallbackKeysRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    if (notificationPermission !== 'granted' || backgroundPushStatus === 'not-configured' || backgroundPushStatus === 'unsupported') return
    let cancelled = false
    registerBackgroundPush().then((status) => {
      if (!cancelled) setBackgroundPushStatus(status)
    })
    return () => { cancelled = true }
    // The initial status is intentionally never "ready" until a live API check completes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // PWA Install State
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null)
  const [isStandalonePwa, setIsStandalonePwa] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false
    return (
      window.matchMedia?.('(display-mode: standalone)').matches ||
      (window.navigator as unknown as { standalone?: boolean }).standalone === true
    )
  })
  const [installBannerDismissed, setInstallBannerDismissed] = useState<boolean>(() => {
    try {
      return localStorage.getItem(INSTALL_DISMISSED_KEY) === 'true'
    } catch {
      return false
    }
  })

  // Listen for beforeinstallprompt & appinstalled
  useEffect(() => {
    const handleBeforeInstall = (e: Event) => {
      e.preventDefault()
      setDeferredPrompt(e as BeforeInstallPromptEvent)
    }
    const handleInstalled = () => {
      setDeferredPrompt(null)
      setIsStandalonePwa(true)
    }
    window.addEventListener('beforeinstallprompt', handleBeforeInstall)
    window.addEventListener('appinstalled', handleInstalled)
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall)
      window.removeEventListener('appinstalled', handleInstalled)
    }
  }, [])

  // Keep todayKey fresh across midnight
  useEffect(() => {
    const interval = window.setInterval(() => {
      const current = toDateKey()
      setTodayKey((prev) => (prev !== current ? current : prev))
      setClockNowMs(Date.now())
    }, 30_000)
    return () => window.clearInterval(interval)
  }, [])

  // Sync theme attribute, localStorage, and mobile theme-color meta tag
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    try {
      localStorage.setItem(THEME_KEY, theme)
    } catch {
      // Ignore storage quota errors
    }
    const metaTheme = document.querySelector('meta[name="theme-color"]')
    if (metaTheme) {
      metaTheme.setAttribute('content', theme === 'dark' ? '#0b0e14' : '#f4f2fb')
    }
  }, [theme])

  // Persist app data
  useEffect(() => {
    if (initialFutureSchemaDetected) {
      // Keep the newer snapshot intact until the user opens a compatible app version.
      setDataStorageError(true)
      return
    }
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ ...data, schemaVersion: 6 }))
      setDataStorageError(false)
      // A recovered session remains marked pending until its data snapshot is safely persisted.
      if (pendingRecoverySessionIdRef.current && data.focusSessions.some(
        (session) => session.id === pendingRecoverySessionIdRef.current
      )) {
        pendingRecoverySessionIdRef.current = null
        setRecoveryPending(false)
      }
    } catch {
      setDataStorageError(true)
    }
  }, [data])

  // Synchronize changes made in another open tab so an older tab is less likely to overwrite new data.
  useEffect(() => {
    const handleStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY && event.newValue) {
        try {
          const parsed = JSON.parse(event.newValue) as Partial<PersistedData>
          const version = (parsed as { schemaVersion?: unknown }).schemaVersion
          if (typeof version === 'number' && Number.isInteger(version) && version > 6) {
            initialFutureSchemaDetected = true
            setDataStorageError(true)
            return
          }
          const normalized = normalizePersistedData(parsed)
          if (normalized) setData(normalized)
        } catch {
          setDataStorageError(true)
        }
      }
      if (event.key === THEME_KEY && (event.newValue === 'dark' || event.newValue === 'light')) {
        setTheme(event.newValue)
      }
    }
    window.addEventListener('storage', handleStorage)
    return () => window.removeEventListener('storage', handleStorage)
  }, [])

  const persistTriggeredKeys = useCallback(() => {
    try {
      localStorage.setItem(TRIGGERED_KEY, JSON.stringify(Array.from(triggeredKeysRef.current).slice(-200)))
    } catch {
      // Ignore storage quota errors
    }
  }, [])

  const addFocusSession = useCallback((label: string, minutes: number, completedAt?: string, stableId?: string) => {
    const safeMinutes = Math.floor(minutes)
    if (!Number.isFinite(safeMinutes) || safeMinutes < MIN_FOCUS_MINUTES || safeMinutes > MAX_FOCUS_MINUTES) return
    const completionDate = completedAt && Number.isFinite(Date.parse(completedAt))
      ? new Date(completedAt)
      : new Date()
    const session: FocusSession = {
      id: stableId && stableId.trim() ? stableId.slice(0, 160) : `foc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      label: label.trim().slice(0, 120) || 'Sesi Fokus Mendalam',
      minutes: safeMinutes,
      date: toDateKey(completionDate),
      completedAt: completionDate.toISOString(),
    }
    setData((prev) => prev.focusSessions.some((item) => item.id === session.id)
      ? prev
      : { ...prev, focusSessions: [session, ...prev.focusSessions].slice(0, MAX_FOCUS_SESSIONS) })
  }, [])

  // Global Focus Timer Ticker
  const timerSnapshotRef = useRef({
    selectedPreset,
    sessionLabel,
    soundEnabled: data.settings.soundEnabled,
    addFocusSession,
  })

  useEffect(() => {
    timerSnapshotRef.current = {
      selectedPreset,
      sessionLabel,
      soundEnabled: data.settings.soundEnabled,
      addFocusSession,
    }
  }, [selectedPreset, sessionLabel, data.settings.soundEnabled, addFocusSession])

  useEffect(() => {
    if (!isRunning) {
      endTimeRef.current = null
      return
    }
    if (!endTimeRef.current) {
      endTimeRef.current = Date.now() + secondsLeft * 1000
    }

    const tick = () => {
      if (!endTimeRef.current) return
      const remaining = Math.min(
        timerSnapshotRef.current.selectedPreset.minutes * 60,
        getRemainingFocusSeconds(endTimeRef.current)
      )
      setSecondsLeft(remaining)

      if (remaining <= 0) {
        const plannedEndAt = endTimeRef.current
        endTimeRef.current = null
        setIsRunning(false)
        if (!completedRef.current) {
          completedRef.current = true
          const snap = timerSnapshotRef.current
          playFocusChime(snap.soundEnabled)
          if (!snap.selectedPreset.isBreak) {
            snap.addFocusSession(
              snap.sessionLabel,
              snap.selectedPreset.minutes,
              plannedEndAt ? new Date(plannedEndAt).toISOString() : undefined,
              plannedEndAt ? `foc-timer-${plannedEndAt}` : undefined,
            )
          }
          setJustFinished(true)
          void sendSystemNotification(
            snap.selectedPreset.isBreak ? 'Waktu Istirahat Selesai!' : 'Sesi Fokus Selesai!',
            snap.selectedPreset.isBreak
              ? 'Waktunya kembali fokus ke prioritas utamamu.'
              : `${snap.sessionLabel} (${snap.selectedPreset.minutes} menit) tercatat ke streak harianmu.`,
            'fokustrack-timer-done'
          )
        }
      }
    }

    const interval = window.setInterval(tick, 1000)
    return () => window.clearInterval(interval)
  }, [isRunning])

  // If the app was closed before the deadline, record the completed session once on the next launch.
  useEffect(() => {
    if (!recoveryPending || recoveredExpiredTimerRef.current) return
    recoveredExpiredTimerRef.current = true
    const snap = timerSnapshotRef.current
    const completionAt = initialTimer.pendingCompletionAt ?? initialTimer.endAt ?? Date.now()
    const completedAt = new Date(completionAt).toISOString()

    if (!snap.selectedPreset.isBreak) {
      const recoverySessionId = `foc-timer-${completionAt}`
      pendingRecoverySessionIdRef.current = recoverySessionId
      if (data.focusSessions.some((session) => session.id === recoverySessionId)) {
        // The recovered record is already present in the persisted snapshot.
        pendingRecoverySessionIdRef.current = null
        setRecoveryPending(false)
      } else {
        snap.addFocusSession(snap.sessionLabel, snap.selectedPreset.minutes, completedAt, recoverySessionId)
      }
    } else {
      setRecoveryPending(false)
    }
    // The stable session ID makes recovery idempotent if the app closes between
    // saving the session and clearing this pending marker.
    if (snap.soundEnabled) playFocusChime(true)
    void sendSystemNotification(
      snap.selectedPreset.isBreak ? 'Waktu Istirahat Selesai!' : 'Sesi Fokus Selesai!',
      snap.selectedPreset.isBreak
        ? 'Waktunya kembali fokus ke prioritas utamamu.'
        : `${snap.sessionLabel} (${snap.selectedPreset.minutes} menit) telah selesai saat aplikasi tidak dibuka.`,
      'fokustrack-timer-recovered'
    )
  }, [recoveryPending, initialTimer.pendingCompletionAt, initialTimer.endAt, data.focusSessions])

  // Persist timer progress once per visible second so refreshes do not discard an active session.
  useEffect(() => {
    try {
      localStorage.setItem(FOCUS_TIMER_STORAGE_KEY, JSON.stringify({
        preset: selectedPreset,
        secondsLeft,
        isRunning,
        endAt: isRunning ? endTimeRef.current : null,
        sessionLabel,
        pendingCompletion: recoveryPending,
        pendingCompletionAt: recoveryPending ? initialTimer.pendingCompletionAt : null,
      }))
      setTimerStorageError(false)
    } catch {
      setTimerStorageError(true)
    }
  }, [selectedPreset, secondsLeft, isRunning, sessionLabel, recoveryPending, initialTimer.pendingCompletionAt])

  // Local foreground reminder scheduler: one timeout for the next due reminder,
  // rather than scanning every activity every second (important for large calendars).
  useEffect(() => {
    let timeoutId: number | undefined

    const checkReminders = () => {
      const now = new Date()
      const nowMs = now.getTime()
      let nextTriggerMs = Number.POSITIVE_INFINITY
      const dueAlarms: ActiveAlarm[] = []
      const snoozedActivityIds = new Set<string>()

      for (const act of data.activities) {
        if (act.completed || !act.reminderEnabled) continue

        let triggerDate: Date
        const isSnoozed = Boolean(act.snoozedUntil)
        if (act.snoozedUntil) {
          triggerDate = new Date(act.snoozedUntil)
        } else {
          const startDt = parseActivityDateTime(act.date, act.startTime)
          triggerDate = subtractMinutes(startDt, act.reminderMinutesBefore)
        }

        const triggerMs = triggerDate.getTime()
        if (!Number.isFinite(triggerMs)) continue
        const triggerKey = `${act.id}|${triggerDate.toISOString()}`
        const elapsedMs = nowMs - triggerMs

        if (triggerMs > nowMs) {
          if (!triggeredKeysRef.current.has(triggerKey)) {
            nextTriggerMs = Math.min(nextTriggerMs, triggerMs)
          }
          continue
        }

        if (triggeredKeysRef.current.has(triggerKey)) continue

        if (elapsedMs <= LOCAL_REMINDER_GRACE_MS) {
          triggeredKeysRef.current.add(triggerKey)
          if (triggeredKeysRef.current.size > 500) {
            const keys = Array.from(triggeredKeysRef.current)
            triggeredKeysRef.current = new Set(keys.slice(-300))
          }
          persistTriggeredKeys()

          // Defer state writes until after the scan so a burst of due reminders
          // results in one activity update and one queue update, not thousands.
          if (act.snoozedUntil) snoozedActivityIds.add(act.id)
          dueAlarms.push({
            triggerKey,
            activity: act,
            triggeredAt: now.toISOString(),
            isSnoozed,
          })

          const offsetText = isSnoozed
            ? 'Pengingat tunda (Snooze)'
            : act.reminderMinutesBefore === 0
              ? 'Dimulai sekarang'
              : `${act.reminderMinutesBefore} menit lagi (${act.startTime})`

          // Server Push owns the system notification when connected; foreground
          // still provides the alarm overlay and in-app sound.
          if (backgroundPushStatus !== 'ready') {
            void sendSystemNotification(
              `⏰ Pengingat: ${act.title}`,
              `${offsetText} · ${act.startTime}–${act.endTime} (${act.category})`,
              triggerKey,
              act.reminderMode === 'silent'
            )
          }
        } else {
          // Mark very old reminders once to prevent repeat work on every wake-up.
          triggeredKeysRef.current.add(triggerKey)
          if (triggeredKeysRef.current.size > 500) {
            const keys = Array.from(triggeredKeysRef.current)
            triggeredKeysRef.current = new Set(keys.slice(-300))
          }
          persistTriggeredKeys()
        }
      }

      if (snoozedActivityIds.size > 0) {
        setData((prev) => ({
          ...prev,
          activities: prev.activities.map((item) =>
            snoozedActivityIds.has(item.id) ? { ...item, snoozedUntil: undefined } : item
          ),
        }))
      }

      if (dueAlarms.length > 0) {
        setAlarmQueue((prev) => {
          const existingKeys = new Set(prev.map((alarm) => alarm.triggerKey))
          const additions = dueAlarms.filter((alarm) => !existingKeys.has(alarm.triggerKey))
          // Activity storage is capped at MAX_ACTIVITIES, so retaining every due
          // alarm here is bounded and prevents silently losing reminders in a burst.
          return additions.length > 0 ? [...prev, ...additions] : prev
        })
        const audibleAlarm = dueAlarms.find((alarm) => alarm.activity.reminderMode === 'alarm')
        const chimeAlarm = dueAlarms.find((alarm) => alarm.activity.reminderMode === 'chime')
        if (audibleAlarm) {
          playAlarmBurst(data.settings.soundEnabled, data.settings.alarmSoundType)
        } else if (chimeAlarm) {
          playFocusChime(data.settings.soundEnabled)
        }
      }

      if (Number.isFinite(nextTriggerMs)) {
        const delay = Math.max(1, Math.min(2_147_000_000, nextTriggerMs - Date.now()))
        timeoutId = window.setTimeout(checkReminders, delay)
      }
    }

    const handleWake = () => {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId)
      checkReminders()
    }

    checkReminders()
    window.addEventListener('focus', handleWake)
    document.addEventListener('visibilitychange', handleWake)
    return () => {
      if (timeoutId !== undefined) window.clearTimeout(timeoutId)
      window.removeEventListener('focus', handleWake)
      document.removeEventListener('visibilitychange', handleWake)
    }
  }, [data.activities, data.settings.soundEnabled, data.settings.alarmSoundType, backgroundPushStatus, persistTriggeredKeys])

  // Habit reminders are local foreground notifications. They do not claim to
  // run reliably when the browser/PWA has been fully stopped.
  useEffect(() => {
    const checkHabitReminders = () => {
      if (notificationPermission !== 'granted') return
      const now = new Date()
      const dateKey = toDateKey(now)
      for (const habit of data.habits) {
        if (!habit.active || habit.archivedAt || !habit.reminderEnabled || !isHabitScheduledOnDate(habit, dateKey)) continue
        const [hour, minute] = habit.reminderTime.split(':').map(Number)
        const scheduledAt = new Date(now.getFullYear(), now.getMonth(), now.getDate(), hour, minute)
        const elapsedMs = now.getTime() - scheduledAt.getTime()
        // A short grace window catches reminders after a suspended tab resumes.
        if (elapsedMs < 0 || elapsedMs > LOCAL_REMINDER_GRACE_MS) continue
        const log = data.habitLogs.find((item) => item.habitId === habit.id && item.date === dateKey)
        if (log?.status === 'done' || log?.status === 'rest') continue
        const reminderKey = `fokustrack-habit-reminder:${habit.id}:${dateKey}`
        let alreadySent = habitReminderFallbackKeysRef.current.has(reminderKey)
        try {
          alreadySent = alreadySent || localStorage.getItem(reminderKey) === 'sent'
          if (!alreadySent) localStorage.setItem(reminderKey, 'sent')
        } catch {
          // The in-memory fallback prevents repeated notifications for this session.
        }
        if (alreadySent) continue
        habitReminderFallbackKeysRef.current.add(reminderKey)
        if (habitReminderFallbackKeysRef.current.size > 500) {
          habitReminderFallbackKeysRef.current = new Set(Array.from(habitReminderFallbackKeysRef.current).slice(-300))
        }
        void sendSystemNotification(`Waktunya: ${habit.name}`, habit.description || 'Saatnya menjaga konsistensi kebiasaanmu.', reminderKey)
      }
    }
    checkHabitReminders()
    const interval = window.setInterval(checkHabitReminders, 15_000)
    return () => window.clearInterval(interval)
  }, [data.habits, data.habitLogs, notificationPermission])

  // Keep server-side push schedules in sync with the local activity list.
  useEffect(() => {
    if (backgroundPushStatus !== 'ready') {
      setBackgroundReminderSyncStatus(backgroundPushStatus === 'error' ? 'error' : 'idle')
      return
    }
    let cancelled = false
    setBackgroundReminderSyncStatus('syncing')
    syncBackgroundReminders(data.activities).then(() => {
      if (!cancelled) {
        setBackgroundReminderSyncStatus('synced')
        setLastReminderSyncAt(new Date().toISOString())
      }
    }).catch(() => {
      if (!cancelled) {
        setBackgroundReminderSyncStatus('error')
        setBackgroundPushStatus('error')
      }
    })
    return () => { cancelled = true }
  }, [data.activities, backgroundPushStatus])

  // Repeat alarm sound while an 'alarm'-mode reminder is actively ringing
  useEffect(() => {
    if (!activeAlarm) return
    if (activeAlarm.activity.reminderMode !== 'alarm') return

    const ringInterval = window.setInterval(() => {
      playAlarmBurst(data.settings.soundEnabled, data.settings.alarmSoundType)
    }, 4000)

    return () => window.clearInterval(ringInterval)
  }, [activeAlarm, data.settings.soundEnabled, data.settings.alarmSoundType])

  function toggleTheme() {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'))
  }

  function addActivity(item: Omit<ActivityItem, 'id' | 'createdAt'>) {
    if (!item.title.trim() || item.title.trim().length > 120 || !isValidDateKey(item.date) ||
      !isValidTime(item.startTime) || !isValidTime(item.endTime) || item.endTime <= item.startTime) return
    unlockAudioContext()
    const newItem: ActivityItem = {
      ...item,
      title: item.title.trim(),
      id: `act-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date().toISOString(),
    }
    setData((prev) => prev.activities.length >= MAX_ACTIVITIES ? prev : ({
      ...prev,
      activities: sortActivities([...prev.activities, newItem]),
    }))
  }

  function updateActivity(id: string, patch: Partial<ActivityItem>) {
    unlockAudioContext()
    setData((prev) => ({
      ...prev,
      activities: sortActivities(prev.activities.map((activity, index) => {
        if (activity.id !== id) return activity
        const next = { ...activity, ...patch }
        if (!next.title.trim() || next.title.trim().length > 120 || !isValidDateKey(next.date) ||
          !isValidTime(next.startTime) || !isValidTime(next.endTime) || next.endTime <= next.startTime) return activity
        return normalizeActivity(next, index)
      })),
    }))
    if (patch.completed === true || patch.reminderEnabled === false) {
      setAlarmQueue((prev) => removeAlarmFromQueue(prev, id, true))
    }
  }

  function toggleActivity(id: string) {
    unlockAudioContext()
    const completedAt = new Date().toISOString()
    setData((prev) => ({
      ...prev,
      activities: prev.activities.map((activity) =>
        activity.id === id
          ? { ...activity, completed: !activity.completed, completedAt: !activity.completed ? completedAt : undefined, snoozedUntil: undefined }
          : activity
      ),
    }))
    setAlarmQueue((prev) => removeAlarmFromQueue(prev, id, true))
  }

  function deleteActivity(id: string) {
    setData((prev) => ({ ...prev, activities: prev.activities.filter((activity) => activity.id !== id) }))
    setAlarmQueue((prev) => removeAlarmFromQueue(prev, id, true))
  }

  function addHabit(item: Omit<HabitItem, 'id' | 'createdAt' | 'active'>) {
    const name = item.name.trim()
    const days = Array.from(new Set(item.daysOfWeek.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))).sort((a, b) => a - b)
    if (!name || name.length > 80 || !days.length || (item.description?.length ?? 0) > 400 ||
      (item.reminderEnabled && !isValidTime(item.reminderTime))) return
    const now = new Date().toISOString()
    const habit: HabitItem = {
      ...item,
      name,
      description: item.description.trim().slice(0, 400),
      daysOfWeek: days,
      scheduleHistory: [{ effectiveFrom: todayKey, daysOfWeek: days }],
      reminderEnabled: item.reminderEnabled === true,
      reminderTime: isValidTime(item.reminderTime) ? item.reminderTime : '19:00',
      active: true,
      id: `habit-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: now,
    }
    setData((prev) => prev.habits.length >= MAX_HABITS ? prev : ({ ...prev, habits: [...prev.habits, habit] }))
  }

  function updateHabit(id: string, patch: Partial<HabitItem>) {
    setData((prev) => ({
      ...prev,
      habits: prev.habits.map((habit) => {
        if (habit.id !== id) return habit
        const next = { ...habit, ...patch, id: habit.id, createdAt: habit.createdAt }
        const name = typeof next.name === 'string' ? next.name.trim().slice(0, 80) : ''
        const days = Array.isArray(next.daysOfWeek)
          ? Array.from(new Set(next.daysOfWeek.filter((day) => Number.isInteger(day) && day >= 0 && day <= 6))).sort((a, b) => a - b)
          : []
        if (!name || !days.length || (next.description?.length ?? 0) > 400) return habit
        let scheduleHistory = Array.isArray(habit.scheduleHistory) && habit.scheduleHistory.length
          ? [...habit.scheduleHistory]
          : [{ effectiveFrom: toDateKey(new Date(habit.createdAt)), daysOfWeek: [...habit.daysOfWeek] }]
        const scheduleChanged = days.length !== habit.daysOfWeek.length || days.some((day, index) => day !== [...habit.daysOfWeek].sort((a, b) => a - b)[index])
        if (scheduleChanged) {
          scheduleHistory = scheduleHistory.filter((revision) => revision.effectiveFrom !== todayKey)
          scheduleHistory.push({ effectiveFrom: todayKey, daysOfWeek: days })
          scheduleHistory.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom))
        }
        return { ...next, name, description: typeof next.description === 'string' ? next.description.slice(0, 400) : '', daysOfWeek: days, scheduleHistory, reminderTime: isValidTime(next.reminderTime) ? next.reminderTime : '19:00' }
      }),
    }))
  }

  function archiveHabit(id: string) {
    const archivedAt = new Date().toISOString()
    setData((prev) => ({
      ...prev,
      habits: prev.habits.map((habit) => habit.id === id ? { ...habit, active: false, archivedAt } : habit),
    }))
  }

  function setHabitLog(habitId: string, date: string, status: HabitLogStatus | null) {
    if (!habitId || !isValidDateKey(date) || date > todayKey || (status !== null && status !== 'done' && status !== 'rest')) return
    const timestamp = new Date().toISOString()
    setData((prev) => {
      const habit = prev.habits.find((item) => item.id === habitId)
      if (!habit || !isHabitScheduledOnDate(habit, date)) return prev
      const existing = prev.habitLogs.find((log) => log.habitId === habitId && log.date === date)
      if (!existing && status === null) return prev
      const without = prev.habitLogs.filter((log) => !(log.habitId === habitId && log.date === date))
      if (status === null) return { ...prev, habitLogs: without }
      if (!existing && without.length >= MAX_HABIT_LOGS) return prev
      const next: HabitLog = {
        id: existing?.id ?? `habit-log-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        habitId,
        date,
        status,
        completedAt: status === 'done' ? timestamp : undefined,
      }
      return { ...prev, habitLogs: [...without, next] }
    })
  }

  function addDailyPriority(item: Omit<DailyPriority, 'id' | 'createdAt' | 'completed' | 'completedAt'>): boolean {
    const title = item.title.trim()
    if (!title || title.length > 120 || !isValidDateKey(item.date) ||
      !Number.isInteger(item.estimatedMinutes) || item.estimatedMinutes < 5 || item.estimatedMinutes > 720) return false
    if (data.dailyPriorities.filter((priority) => priority.date === item.date).length >= 3 || data.dailyPriorities.length >= MAX_DAILY_PRIORITIES) return false
    setData((prev) => {
      if (prev.dailyPriorities.filter((priority) => priority.date === item.date).length >= 3 || prev.dailyPriorities.length >= MAX_DAILY_PRIORITIES) return prev
      const priority: DailyPriority = {
        ...item,
        title,
        importance: item.importance === 'high' || item.importance === 'low' ? item.importance : 'medium',
        completed: false,
        id: `priority-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
        createdAt: new Date().toISOString(),
      }
      return { ...prev, dailyPriorities: [...prev.dailyPriorities, priority] }
    })
    return true
  }

  function toggleDailyPriority(id: string) {
    const completedAt = new Date().toISOString()
    setData((prev) => ({
      ...prev,
      dailyPriorities: prev.dailyPriorities.map((priority) => priority.id === id
        ? { ...priority, completed: !priority.completed, completedAt: !priority.completed ? completedAt : undefined }
        : priority),
    }))
  }

  function deleteDailyPriority(id: string) {
    setData((prev) => ({ ...prev, dailyPriorities: prev.dailyPriorities.filter((priority) => priority.id !== id) }))
  }

  function addTransaction(item: Omit<TransactionItem, 'id' | 'createdAt'>) {
    if (!item.title.trim() || item.title.trim().length > 120 || !isValidDateKey(item.date) ||
      !Number.isSafeInteger(item.amount) || item.amount <= 0 || item.amount > MAX_TRANSACTION_AMOUNT) return
    if (!transactionCategories.includes(item.category) || !isTransactionCategoryAllowed(item.type, item.category)) return
    const newTx: TransactionItem = {
      ...item,
      spendingKind: item.type === 'expense' ? (item.spendingKind === 'want' || item.spendingKind === 'additional' ? item.spendingKind : 'mandatory') : undefined,
      title: item.title.trim(),
      id: `tx-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt: new Date().toISOString(),
    }
    setData((prev) => prev.transactions.length >= MAX_TRANSACTIONS ? prev : ({
      ...prev,
      transactions: [newTx, ...prev.transactions],
    }))
  }

  function deleteTransaction(id: string) {
    setData((prev) => ({
      ...prev,
      transactions: prev.transactions.filter((t) => t.id !== id),
    }))
  }

  function updateTransaction(id: string, patch: Partial<TransactionItem>) {
    setData((prev) => ({
      ...prev,
      transactions: prev.transactions.map((transaction) => {
        if (transaction.id !== id) return transaction
        const next = { ...transaction, ...patch, id: transaction.id, createdAt: transaction.createdAt }
        if (!next.title.trim() || next.title.trim().length > 120 || !isValidDateKey(next.date) ||
          !Number.isSafeInteger(next.amount) || next.amount <= 0 || !isTransactionCategoryAllowed(next.type, next.category) ||
          (next.spendingKind !== undefined && next.spendingKind !== 'mandatory' && next.spendingKind !== 'additional' && next.spendingKind !== 'want')) return transaction
        return { ...next, title: next.title.trim() }
      }),
    }))
  }

  function updateBudgetSettings(patch: Partial<BudgetSettings>) {
    setData((prev) => {
      const next = { ...prev.budgetSettings, ...patch }
      const limit = (value: unknown) => typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
        ? Math.min(MAX_TRANSACTION_AMOUNT, value) : 0
      const categoryLimits: BudgetSettings['categoryLimits'] = patch.categoryLimits
        ? {}
        : { ...prev.budgetSettings.categoryLimits }
      if (patch.categoryLimits) {
        for (const [key, value] of Object.entries(patch.categoryLimits)) {
          if (transactionCategories.includes(key as TransactionCategory)) {
            const safe = limit(value)
            if (safe > 0) categoryLimits[key as TransactionCategory] = safe
          }
        }
      }
      return { ...prev, budgetSettings: { weeklyLimit: limit(next.weeklyLimit), monthlyLimit: limit(next.monthlyLimit), categoryLimits } }
    })
  }

  function addSavingsGoal(item: Omit<SavingsGoal, 'id' | 'createdAt'>) {
    const name = item.name.trim()
    if (!name || name.length > 100 || !Number.isSafeInteger(item.targetAmount) || item.targetAmount <= 0 ||
      (item.deadline !== undefined && !isValidDateKey(item.deadline))) return
    const goal: SavingsGoal = { ...item, name, id: `goal-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, createdAt: new Date().toISOString() }
    setData((prev) => prev.savingsGoals.length >= MAX_SAVINGS_GOALS ? prev : ({ ...prev, savingsGoals: [...prev.savingsGoals, goal] }))
  }

  function updateSavingsGoal(id: string, patch: Partial<SavingsGoal>) {
    setData((prev) => ({
      ...prev,
      savingsGoals: prev.savingsGoals.map((goal) => {
        if (goal.id !== id) return goal
        const next = { ...goal, ...patch, id: goal.id, createdAt: goal.createdAt }
        const name = typeof next.name === 'string' ? next.name.trim().slice(0, 100) : ''
        if (!name || !Number.isSafeInteger(next.targetAmount) || next.targetAmount <= 0 || (next.deadline !== undefined && !isValidDateKey(next.deadline))) return goal
        return { ...next, name }
      }),
    }))
  }

  function deleteSavingsGoal(id: string) {
    setData((prev) => ({ ...prev, savingsGoals: prev.savingsGoals.filter((goal) => goal.id !== id), savingsContributions: prev.savingsContributions.filter((entry) => entry.goalId !== id) }))
  }

  function allocateSavings(goalId: string, amount: number): boolean {
    const currentNetBalance = data.transactions.reduce((sum, entry) => sum + (entry.type === 'income' ? entry.amount : -entry.amount), 0)
    const currentAllocated = getAllocatedSavingsTotal(data.savingsContributions)
    if (!Number.isSafeInteger(amount) || amount <= 0 || !data.savingsGoals.some((goal) => goal.id === goalId) || amount > currentNetBalance - currentAllocated) return false
    setData((prev) => {
      const allocated = getAllocatedSavingsTotal(prev.savingsContributions)
      const net = prev.transactions.reduce((sum, entry) => sum + (entry.type === 'income' ? entry.amount : -entry.amount), 0)
      if (!prev.savingsGoals.some((goal) => goal.id === goalId) || amount > net - allocated || prev.savingsContributions.length >= MAX_SAVINGS_CONTRIBUTIONS) return prev
      return { ...prev, savingsContributions: [...prev.savingsContributions, { id: `saving-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`, goalId, amount, date: todayKey, createdAt: new Date().toISOString() }] }
    })
    return true
  }

  function withdrawSavings(goalId: string, amount: number): boolean {
    const goal = data.savingsGoals.find((item) => item.id === goalId)
    const saved = getSavingsTotals(data.savingsGoals, data.savingsContributions).items.find((item) => item.id === goalId)?.savedAmount ?? 0
    if (!goal || !Number.isSafeInteger(amount) || amount <= 0 || amount > saved || data.savingsContributions.length >= MAX_SAVINGS_CONTRIBUTIONS) return false
    setData((prev) => {
      const previousSaved = getSavingsTotals(prev.savingsGoals, prev.savingsContributions).items.find((item) => item.id === goalId)?.savedAmount ?? 0
      if (!prev.savingsGoals.some((item) => item.id === goalId) || amount > previousSaved || prev.savingsContributions.length >= MAX_SAVINGS_CONTRIBUTIONS) return prev
      return {
        ...prev,
        savingsContributions: [...prev.savingsContributions, {
          id: `saving-return-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          goalId,
          amount: -amount,
          date: todayKey,
          createdAt: new Date().toISOString(),
        }],
      }
    })
    return true
  }

  function addWishlistItem(item: Omit<WishlistItem, 'id' | 'createdAt' | 'status' | 'cooldownUntil'>) {
    const name = item.name.trim()
    if (!name || name.length > 100 || !Number.isSafeInteger(item.estimatedPrice) || item.estimatedPrice <= 0 ||
      item.reason.length > 400 || (item.targetDate !== undefined && !isValidDateKey(item.targetDate))) return
    const createdAt = new Date().toISOString()
    const wishlist: WishlistItem = {
      ...item, name, status: 'planned', id: `wish-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      createdAt, cooldownUntil: item.kind === 'want' ? new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString() : undefined,
    }
    setData((prev) => prev.wishlistItems.length >= MAX_WISHLIST_ITEMS ? prev : ({ ...prev, wishlistItems: [wishlist, ...prev.wishlistItems] }))
  }

  function updateWishlistItem(id: string, patch: Partial<WishlistItem>) {
    setData((prev) => ({
      ...prev,
      wishlistItems: prev.wishlistItems.map((item) => {
        if (item.id !== id) return item
        const next = { ...item, ...patch, id: item.id, createdAt: item.createdAt }
        const name = typeof next.name === 'string' ? next.name.trim().slice(0, 100) : ''
        const reason = typeof next.reason === 'string' ? next.reason.slice(0, 400) : ''
        if (!name || !Number.isSafeInteger(next.estimatedPrice) || next.estimatedPrice <= 0 ||
          (next.kind !== 'need' && next.kind !== 'want') ||
          (next.targetDate !== undefined && !isValidDateKey(next.targetDate))) return item
        const cooldownUntil = next.kind === 'want' && item.kind !== 'want'
          ? new Date(Date.now() + 72 * 60 * 60 * 1000).toISOString()
          : next.kind === 'need' ? undefined : next.cooldownUntil
        return { ...next, name, reason, cooldownUntil }
      }),
    }))
  }

  function deleteWishlistItem(id: string) {
    setData((prev) => ({ ...prev, wishlistItems: prev.wishlistItems.filter((item) => item.id !== id) }))
  }

  function markWishlistPurchased(id: string, allowEarly = false): boolean {
    const item = data.wishlistItems.find((entry) => entry.id === id)
    if (!item || item.status === 'purchased') return false
    const stillCooling = item.kind === 'want' && item.cooldownUntil && Date.parse(item.cooldownUntil) > Date.now()
    if (stillCooling && !allowEarly) return false
    setData((prev) => ({ ...prev, wishlistItems: prev.wishlistItems.map((entry) => entry.id === id ? { ...entry, status: 'purchased', purchasedAt: new Date().toISOString() } : entry) }))
    return true
  }

  function updateSettings(patch: Partial<AppSettings>) {
    setData((prev) => ({
      ...prev,
      settings: normalizeSettings({ ...prev.settings, ...patch }),
    }))
  }

  // Focus timer controls
  function selectPreset(preset: FocusPreset) {
    if (isRunning) return
    const minutes = Math.floor(Number(preset.minutes))
    if (!Number.isFinite(minutes) || minutes < MIN_FOCUS_MINUTES || minutes > MAX_FOCUS_MINUTES) return

    unlockAudioContext()
    setIsRunning(false)
    endTimeRef.current = null
    completedRef.current = false
    setJustFinished(false)
    setRecoveryPending(false)
    setSelectedPreset({
      id: typeof preset.id === 'string' && preset.id.trim() ? preset.id.slice(0, 80) : `custom-${minutes}`,
      label: typeof preset.label === 'string' && preset.label.trim() ? preset.label.slice(0, 80) : `${minutes} menit`,
      minutes,
      isBreak: preset.isBreak === true,
    })
    setSecondsLeft(minutes * 60)
  }

  function startPauseTimer() {
    unlockAudioContext()
    if (isRunning) {
      setIsRunning(false)
      endTimeRef.current = null
      return
    }
    const startingSeconds = secondsLeft === 0 ? selectedPreset.minutes * 60 : secondsLeft
    if (secondsLeft === 0 || justFinished) {
      completedRef.current = false
      setJustFinished(false)
      setRecoveryPending(false)
      if (secondsLeft === 0) setSecondsLeft(startingSeconds)
    }
    endTimeRef.current = Date.now() + startingSeconds * 1000
    setIsRunning(true)
  }

  function resetTimer() {
    setIsRunning(false)
    endTimeRef.current = null
    completedRef.current = false
    setJustFinished(false)
    setRecoveryPending(false)
    setSecondsLeft(selectedPreset.minutes * 60)
  }

  function completeTimerNow() {
    if (selectedPreset.isBreak) return
    unlockAudioContext()
    if (completedRef.current) return
    const totalSeconds = selectedPreset.minutes * 60
    const rawSecondsLeft = isRunning && endTimeRef.current
      ? Math.ceil((endTimeRef.current - Date.now()) / 1000)
      : secondsLeft
    const elapsedMinutes = getElapsedFocusMinutes(totalSeconds, rawSecondsLeft)
    if (elapsedMinutes < 1) return
    addFocusSession(sessionLabel, Math.min(selectedPreset.minutes, elapsedMinutes))
    completedRef.current = true
    playFocusChime(data.settings.soundEnabled)
    setIsRunning(false)
    endTimeRef.current = null
    setSecondsLeft(selectedPreset.minutes * 60)
    setJustFinished(true)
  }

  function startFocusForActivity(title: string, onNavigate?: (tab: AppTab) => void) {
    // Starting from Beranda must honor the custom duration selected on the Focus page.
    // A currently selected break preset falls back to the standard 25-minute focus preset.
    const hasPausedTimer = secondsLeft > 0 && secondsLeft < selectedPreset.minutes * 60
    if (isRunning || hasPausedTimer) {
      if (onNavigate) onNavigate('focus')
      return
    }
    unlockAudioContext()
    const targetPreset = selectedPreset.isBreak ? FOCUS_PRESETS[0] : selectedPreset
    setSelectedPreset(targetPreset)
    setSessionLabel(title.trim().slice(0, 120) || 'Sesi Fokus Mendalam')
    setSecondsLeft(targetPreset.minutes * 60)
    completedRef.current = false
    setJustFinished(false)
    setRecoveryPending(false)
    endTimeRef.current = Date.now() + targetPreset.minutes * 60 * 1000
    setIsRunning(true)
    if (onNavigate) onNavigate('focus')
  }

  // Reminder & Notification controls
  async function requestNotifications(): Promise<BrowserNotificationStatus> {
    unlockAudioContext()
    const status = await requestBrowserNotificationPermission()
    setNotificationPermission(status)
    if (status === 'granted') {
      const pushStatus = await registerBackgroundPush()
      setBackgroundPushStatus(pushStatus)
      if (pushStatus === 'ready') {
        setBackgroundReminderSyncStatus('syncing')
        try {
          await syncBackgroundReminders(data.activities)
          setBackgroundReminderSyncStatus('synced')
          setLastReminderSyncAt(new Date().toISOString())
        } catch {
          setBackgroundReminderSyncStatus('error')
          setBackgroundPushStatus('error')
        }
      } else {
        setBackgroundReminderSyncStatus('idle')
      }
    }
    return status
  }

  function snoozeActiveAlarm(minutes = 5) {
    if (!activeAlarm) return
    const safeMinutes = Number.isFinite(minutes) ? Math.min(60, Math.max(1, Math.floor(minutes))) : 5
    const targetId = activeAlarm.activity.id
    const snoozeTime = new Date(Date.now() + safeMinutes * 60_000).toISOString()
    setData((prev) => ({
      ...prev,
      activities: prev.activities.map((a) =>
        a.id === targetId ? { ...a, snoozedUntil: snoozeTime } : a
      ),
    }))
    setAlarmQueue((prev) => prev.slice(1))
  }

  function dismissActiveAlarm(markCompleted = false) {
    if (!activeAlarm) return
    const targetId = activeAlarm.activity.id
    if (markCompleted && targetId !== 'test-alarm') {
      toggleActivity(targetId)
      return
    }
    setAlarmQueue((prev) => removeAlarmFromQueue(prev, targetId, false))
  }

  function triggerTestAlarm() {
    unlockAudioContext()
    const now = new Date()
    const hh = String(now.getHours()).padStart(2, '0')
    const mm = String(now.getMinutes()).padStart(2, '0')
    const end = new Date(now.getTime() + 60_000)
    const endTime = `${String(end.getHours()).padStart(2, '0')}:${String(end.getMinutes()).padStart(2, '0')}`
    const sampleActivity: ActivityItem = {
      id: 'test-alarm',
      title: 'Tes Pengingat & Alarm FokusTrack',
      date: todayKey,
      startTime: `${hh}:${mm}`,
      endTime,
      category: 'Kerja',
      priority: 'Tinggi',
      completed: false,
      notes: 'Ini adalah simulasi alarm & notifikasi kegiatanmu.',
      reminderEnabled: true,
      reminderMinutesBefore: 0,
      reminderMode: 'alarm',
      createdAt: now.toISOString(),
    }
    setAlarmQueue((prev) => [
      ...prev,
      {
        triggerKey: `test-${now.getTime()}`,
        activity: sampleActivity,
        triggeredAt: now.toISOString(),
      },
    ])
    playAlarmBurst(data.settings.soundEnabled, data.settings.alarmSoundType)
    if (backgroundPushStatus === 'ready') {
      void sendBackgroundPushTest().then((sent) => {
        if (!sent) {
          setBackgroundPushStatus('error')
          void sendSystemNotification(
            '⏰ Tes Alarm FokusTrack',
            'Push server tidak merespons. Ini adalah notifikasi lokal dari aplikasi.',
            'fokustrack-test-alarm-fallback'
          )
        }
      })
    } else {
      void sendSystemNotification(
        '⏰ Tes Alarm FokusTrack',
        'Uji notifikasi sistem FokusTrack. Suara notifikasi mengikuti pengaturan perangkat.',
        'fokustrack-test-alarm'
      )
    }
  }

  // PWA Install controls
  function dismissInstallBanner() {
    setInstallBannerDismissed(true)
    try {
      localStorage.setItem(INSTALL_DISMISSED_KEY, 'true')
    } catch {
      // Ignore
    }
  }

  async function promptInstallPwa(): Promise<boolean> {
    if (!deferredPrompt) return false
    try {
      await deferredPrompt.prompt()
      const choice = await deferredPrompt.userChoice
      if (choice.outcome === 'accepted') {
        setDeferredPrompt(null)
        setIsStandalonePwa(true)
        return true
      }
      return false
    } catch {
      return false
    }
  }

  // Metrics & Streak (100% accurate, 0 when consistency has not started)
  const metrics = useMemo(() => {
    const todayFocusMinutes = data.focusSessions
      .filter((s) => s.date === todayKey)
      .reduce((acc, s) => acc + s.minutes, 0)

    const todayTasks = data.activities.filter((a) => a.date === todayKey)
    const completedTodayTasks = todayTasks.filter((a) => a.completed).length

    const focusRatio =
      data.settings.dailyFocusGoalMinutes > 0
        ? Math.min(1, todayFocusMinutes / data.settings.dailyFocusGoalMinutes)
        : 0
    const taskRatio = todayTasks.length > 0 ? completedTodayTasks / todayTasks.length : 0
    const todayGoalProgress = Math.round(
      (todayTasks.length > 0 ? focusRatio * 0.6 + taskRatio * 0.4 : focusRatio) * 100
    )

    // Consistency is based on actual completion timestamps, so a task completed
    // after midnight counts on the day it was actually completed.
    const consistency = calculateConsistency(
      data.focusSessions,
      data.activities,
      data.streakResetAt,
      new Date(clockNowMs),
    )
    const { hasStartedConsistency, streakCount } = consistency

    const upcomingRemindersCount = data.activities.filter((activity) => {
      if (activity.completed || !activity.reminderEnabled) return false
      const triggerDate = activity.snoozedUntil
        ? new Date(activity.snoozedUntil)
        : subtractMinutes(
            parseActivityDateTime(activity.date, activity.startTime),
            activity.reminderMinutesBefore
          )
      return Number.isFinite(triggerDate.getTime()) && triggerDate.getTime() >= clockNowMs
    }).length

    const monthPrefix = todayKey.slice(0, 7)
    let totalBalance = 0
    let monthIncome = 0
    let monthExpense = 0
    let todayExpense = 0

    for (const tx of data.transactions) {
      if (tx.type === 'income') {
        totalBalance += tx.amount
        if (tx.date.startsWith(monthPrefix)) monthIncome += tx.amount
      } else {
        totalBalance -= tx.amount
        if (tx.date.startsWith(monthPrefix)) monthExpense += tx.amount
        if (tx.date === todayKey) todayExpense += tx.amount
      }
    }

    const remainingDailyBudget = data.settings.dailyBudgetLimit - todayExpense
    const totalAllocatedSavings = getAllocatedSavingsTotal(data.savingsContributions)
    const availableBalance = getAvailableBalance(totalBalance, data.savingsContributions)

    return {
      streakCount,
      hasStartedConsistency,
      todayFocusMinutes,
      todayGoalProgress,
      totalBalance,
      totalAllocatedSavings,
      availableBalance,
      monthIncome,
      monthExpense,
      todayExpense,
      remainingDailyBudget,
      upcomingRemindersCount,
    }
  }, [data, todayKey, clockNowMs])

  function exportBackupJson(): string {
    // Compact JSON reduces the chance that a valid local snapshot exceeds restore limits.
    return JSON.stringify(data)
  }

  function importBackupJson(jsonString: string): boolean {
    // Check encoded byte size before JSON.parse to avoid parsing an oversized user-selected file.
    if (typeof jsonString !== 'string' || jsonString.length === 0 || new Blob([jsonString]).size > MAX_BACKUP_BYTES) return false
    try {
      const parsed = JSON.parse(jsonString) as Partial<PersistedData>
      const schemaVersion = (parsed as { schemaVersion?: unknown }).schemaVersion
      if (schemaVersion !== undefined && schemaVersion !== 3 && schemaVersion !== 4 && schemaVersion !== 5 && schemaVersion !== 6) return false
      const normalized = normalizePersistedData(parsed)
      if (!normalized) return false
      if (parsed.transactions && normalized.transactions.length !== parsed.transactions.length) return false
      if (Array.isArray(parsed.focusSessions) && normalized.focusSessions.length !== parsed.focusSessions.length) return false
      if (Array.isArray(parsed.habits) && normalized.habits.length !== parsed.habits.length) return false
      if (Array.isArray(parsed.habitLogs) && normalized.habitLogs.length !== parsed.habitLogs.length) return false
      if (Array.isArray(parsed.dailyPriorities) && normalized.dailyPriorities.length !== parsed.dailyPriorities.length) return false
      if (Array.isArray(parsed.savingsGoals) && normalized.savingsGoals.length !== parsed.savingsGoals.length) return false
      if (Array.isArray(parsed.savingsContributions) && normalized.savingsContributions.length !== parsed.savingsContributions.length) return false
      if (Array.isArray(parsed.wishlistItems) && normalized.wishlistItems.length !== parsed.wishlistItems.length) return false
      setData(normalized)
      return true
    } catch {
      return false
    }
  }

  function resetStreakOnly() {
    setData((prev) => ({
      ...prev,
      streakResetAt: new Date().toISOString(),
    }))
  }

  function resetAllData() {
    triggeredKeysRef.current.clear()
    persistTriggeredKeys()
    setAlarmQueue([])
    setIsRunning(false)
    endTimeRef.current = null
    completedRef.current = false
    setJustFinished(false)
    setRecoveryPending(false)
    pendingRecoverySessionIdRef.current = null
    setSelectedPreset(FOCUS_PRESETS[0])
    setSessionLabel('Sesi Fokus Mendalam')
    setSecondsLeft(FOCUS_PRESETS[0].minutes * 60)
    try {
      localStorage.removeItem(FOCUS_TIMER_STORAGE_KEY)
      localStorage.removeItem(LEGACY_FOCUS_TIMER_STORAGE_KEY)
      localStorage.removeItem(STORAGE_KEY)
      localStorage.removeItem(PREVIOUS_STORAGE_KEY)
      localStorage.removeItem(LEGACY_STORAGE_KEY)
      localStorage.removeItem(EARLIEST_STORAGE_KEY)
      localStorage.removeItem(LEGACY_TRIGGERED_KEY)
      initialFutureSchemaDetected = false
    } catch {
      setTimerStorageError(true)
      setDataStorageError(true)
    }
    setData(getEmptyData())
  }

  function loadSampleData() {
    const today = toDateKey()
    const now = new Date()
    const sampleTimestamp = now.getTime()
    const sampleDate = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
    const sampleDateKey = toDateKey(sampleDate)
    const nextHour = '09'
    const nextEndHour = '10'

    setData((prev) => {
      // Seed actions must never replace user data or append the same fixtures repeatedly.
      if (
        prev.activities.some((item) => item.id.startsWith('sample-act-')) ||
        prev.transactions.some((item) => item.id.startsWith('sample-tx-'))
      ) return prev

      const sampleActivities: ActivityItem[] = [
        {
          id: `sample-act-1-${sampleTimestamp}`,
          title: 'Deep Work: Prioritas Utama Hari Ini',
          date: sampleDateKey,
          startTime: `${nextHour}:00`,
          endTime: `${nextEndHour}:00`,
          category: 'Kerja',
          priority: 'Tinggi',
          completed: false,
          notes: 'Fokus penuh dengan pengingat.',
          reminderEnabled: true,
          reminderMinutesBefore: 10,
          reminderMode: 'alarm',
          createdAt: now.toISOString(),
        },
        {
          id: `sample-act-2-${sampleTimestamp}`,
          title: 'Evaluasi Anggaran Harian',
          date: sampleDateKey,
          startTime: '11:00',
          endTime: '11:30',
          category: 'Pribadi',
          priority: 'Sedang',
          completed: false,
          reminderEnabled: true,
          reminderMinutesBefore: 5,
          reminderMode: 'chime',
          createdAt: now.toISOString(),
        },
      ]
      if (prev.activities.length + 2 > MAX_ACTIVITIES || prev.transactions.length + 2 > MAX_TRANSACTIONS) return prev

      const sampleTransactions: TransactionItem[] = [
        {
          id: `sample-tx-1-${sampleTimestamp}`,
          title: 'Saldo Tabungan Awal',
          amount: 2500000,
          type: 'income',
          category: 'Tabungan',
          date: today,
          createdAt: now.toISOString(),
        },
        {
          id: `sample-tx-2-${sampleTimestamp}`,
          title: 'Sarapan & Kopi',
          amount: 28000,
          type: 'expense',
          category: 'Makan & Minum',
          date: today,
          createdAt: now.toISOString(),
        },
      ]
      return {
        ...prev,
        activities: sortActivities([...prev.activities, ...sampleActivities]),
        transactions: [...prev.transactions, ...sampleTransactions],
      }
    })
  }

  const updateSessionLabel = useCallback((label: string) => {
    setSessionLabel(label.slice(0, 120))
  }, [])

  return (
    <AppContext.Provider
      value={{
        theme,
        toggleTheme,
        todayKey,
        activities: data.activities,
        addActivity,
        updateActivity,
        toggleActivity,
        deleteActivity,
        transactions: data.transactions,
        addTransaction,
        deleteTransaction,
        updateTransaction,
        budgetSettings: data.budgetSettings,
        updateBudgetSettings,
        savingsGoals: data.savingsGoals,
        savingsContributions: data.savingsContributions,
        addSavingsGoal,
        updateSavingsGoal,
        deleteSavingsGoal,
        allocateSavings,
        withdrawSavings,
        wishlistItems: data.wishlistItems,
        addWishlistItem,
        updateWishlistItem,
        deleteWishlistItem,
        markWishlistPurchased,
        habits: data.habits,
        habitLogs: data.habitLogs,
        dailyPriorities: data.dailyPriorities,
        addHabit,
        updateHabit,
        archiveHabit,
        setHabitLog,
        addDailyPriority,
        toggleDailyPriority,
        deleteDailyPriority,
        focusSessions: data.focusSessions,
        addFocusSession,
        settings: data.settings,
        updateSettings,
        ...metrics,
        selectedPreset,
        secondsLeft,
        isRunning,
        sessionLabel,
        setSessionLabel: updateSessionLabel,
        storageError,
        justFinished,
        selectPreset,
        startPauseTimer,
        resetTimer,
        completeTimerNow,
        startFocusForActivity,
        notificationPermission,
        requestNotifications,
        backgroundPushStatus,
        backgroundReminderSyncStatus,
        lastReminderSyncAt,
        activeAlarm,
        snoozeActiveAlarm,
        dismissActiveAlarm,
        triggerTestAlarm,
        canInstallPwa: Boolean(deferredPrompt),
        isStandalonePwa,
        installBannerDismissed,
        dismissInstallBanner,
        promptInstallPwa,
        exportBackupJson,
        importBackupJson,
        resetStreakOnly,
        resetAllData,
        loadSampleData,
      }}
    >
      {children}
    </AppContext.Provider>
  )
}

export function useApp() {
  const ctx = useContext(AppContext)
  if (!ctx) throw new Error('useApp must be used inside AppProvider')
  return ctx
}
