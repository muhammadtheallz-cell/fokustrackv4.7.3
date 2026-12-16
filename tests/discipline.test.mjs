import test from 'node:test'
import assert from 'node:assert/strict'
import {
  addDaysKey,
  calculateHabitStreak,
  canAddDailyPriority,
  getDueHabitProgress,
  getHabitStats,
  getMonthRange,
  getWeekRange,
  isHabitScheduledOnDate,
} from '../src/utils/discipline.js'

const habit = { id: 'h1', daysOfWeek: [1, 2, 3, 4, 5], active: true }

function log(date, status = 'done') {
  return { id: `${date}-${status}`, habitId: 'h1', date, status }
}

test('habit recurrence uses local JavaScript weekdays, Sunday=0', () => {
  assert.equal(isHabitScheduledOnDate(habit, '2026-12-15'), true) // Tuesday
  assert.equal(isHabitScheduledOnDate(habit, '2026-12-20'), false) // Sunday
})

test('habit streak ignores unscheduled days between scheduled completions', () => {
  const scheduled = { ...habit, daysOfWeek: [1, 3, 5] }
  const logs = [log('2026-12-14'), log('2026-12-11'), log('2026-12-09')]
  assert.equal(calculateHabitStreak(scheduled, logs, '2026-12-15'), 3)
})

test('an incomplete current day does not break yesterday streak', () => {
  assert.equal(calculateHabitStreak(habit, [log('2026-12-14')], '2026-12-15'), 1)
})

test('a missed past scheduled day breaks a habit streak', () => {
  const logs = [log('2026-12-11'), log('2026-12-09')]
  assert.equal(calculateHabitStreak(habit, logs, '2026-12-15'), 0)
})

test('declared rest days are neutral in a streak and excluded from consistency denominator', () => {
  const logs = [log('2026-12-15', 'rest'), log('2026-12-14', 'done'), log('2026-12-11', 'done')]
  assert.equal(calculateHabitStreak(habit, logs, '2026-12-15'), 2)
  const stats = getHabitStats(habit, logs, '2026-12-14', '2026-12-15', '2026-12-15')
  assert.deepEqual(stats, { scheduled: 1, completed: 1, rested: 1, missed: 0, percentage: 100 })
})

test('weekly range starts Monday and ends Sunday', () => {
  assert.deepEqual(getWeekRange('2026-12-15'), { start: '2026-12-14', end: '2026-12-20' })
  assert.equal(addDaysKey('2026-12-31', 1), '2027-01-01')
})

test('daily habit progress counts done and rest separately', () => {
  const habits = [habit, { ...habit, id: 'h2' }, { ...habit, id: 'h3', daysOfWeek: [2] }]
  const logs = [log('2026-12-15', 'done'), { ...log('2026-12-15', 'rest'), habitId: 'h2' }]
  assert.deepEqual(getDueHabitProgress(habits, logs, '2026-12-15'), {
    due: 3, completed: 1, rested: 1, remaining: 1, percentage: 67,
  })
})

test('daily priority limit is three per date and does not block another date', () => {
  const priorities = [1, 2, 3].map((n) => ({ id: String(n), date: '2026-12-15' }))
  assert.equal(canAddDailyPriority(priorities, '2026-12-15'), false)
  assert.equal(canAddDailyPriority(priorities, '2026-12-16'), true)
})


test('calendar month range handles leap years and month boundaries', () => {
  assert.deepEqual(getMonthRange('2024-02-15'), { start: '2024-02-01', end: '2024-02-29' })
  assert.deepEqual(getMonthRange('2026-12-01'), { start: '2026-12-01', end: '2026-12-31' })
})


test('habit statistics and streaks never count dates before habit creation', () => {
  const created = { ...habit, createdAt: '2026-12-16T08:00:00.000Z' }
  const logs = [log('2026-12-16'), log('2026-12-17')]
  const stats = getHabitStats(created, logs, '2026-12-14', '2026-12-17', '2026-12-17')
  assert.equal(stats.scheduled, 2)
  assert.equal(stats.completed, 2)
  assert.equal(stats.missed, 0)
  assert.equal(stats.percentage, 100)
  assert.equal(calculateHabitStreak(created, logs, '2026-12-17'), 2)
  assert.equal(isHabitScheduledOnDate(created, '2026-12-15'), false)
})

test('habit schedule history preserves past recurrence after a schedule change', () => {
  const scheduled = {
    ...habit,
    createdAt: '2026-12-14T08:00:00.000Z',
    daysOfWeek: [0, 6],
    scheduleHistory: [
      { effectiveFrom: '2026-12-14', daysOfWeek: [1, 2, 3, 4, 5] },
      { effectiveFrom: '2026-12-16', daysOfWeek: [0, 6] },
    ],
  }
  assert.equal(isHabitScheduledOnDate(scheduled, '2026-12-15'), true)
  assert.equal(isHabitScheduledOnDate(scheduled, '2026-12-16'), false)
  assert.equal(isHabitScheduledOnDate(scheduled, '2026-12-19'), true)
})
