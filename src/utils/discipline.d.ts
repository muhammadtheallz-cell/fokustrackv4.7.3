import type { HabitItem, HabitLog, DailyPriority } from '../types'
export function isDateKey(value: unknown): value is string
export function addDaysKey(dateKey: string, amount: number): string
export function getWeekRange(dateKey: string): { start: string; end: string }
export function getMonthRange(dateKey: string): { start: string; end: string }
export function isHabitScheduledOnDate(habit: HabitItem, dateKey: string): boolean
export function calculateHabitStreak(habit: HabitItem, logs: HabitLog[], todayKey: string): number
export function getHabitStats(habit: HabitItem, logs: HabitLog[], startKey: string, endKey: string, todayKey?: string): { scheduled: number; completed: number; rested: number; missed: number; percentage: number }
export function getDueHabitProgress(habits: HabitItem[], logs: HabitLog[], dateKey: string): { due: number; completed: number; rested: number; remaining: number; percentage: number }
export function canAddDailyPriority(priorities: DailyPriority[], dateKey: string, max?: number): boolean
