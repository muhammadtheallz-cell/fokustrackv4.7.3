/** Local-calendar helpers shared by the habit and planner modules. */
export function isDateKey(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

export function addDaysKey(dateKey, amount) {
  if (!isDateKey(dateKey) || !Number.isInteger(amount)) return ''
  const [year, month, day] = dateKey.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  date.setDate(date.getDate() + amount)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function getWeekRange(dateKey) {
  if (!isDateKey(dateKey)) return { start: '', end: '' }
  const [year, month, day] = dateKey.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  const offset = (date.getDay() + 6) % 7
  return { start: addDaysKey(dateKey, -offset), end: addDaysKey(dateKey, 6 - offset) }
}

export function getMonthRange(dateKey) {
  if (!isDateKey(dateKey)) return { start: '', end: '' }
  const [year, month] = dateKey.split('-').map(Number)
  const lastDay = new Date(year, month, 0).getDate()
  return {
    start: `${year}-${String(month).padStart(2, '0')}-01`,
    end: `${year}-${String(month).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  }
}

function timestampToDateKey(value) {
  if (typeof value !== 'string' || !Number.isFinite(Date.parse(value))) return ''
  const date = new Date(value)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function getHabitCreatedDateKey(habit) {
  return timestampToDateKey(habit?.createdAt) || '0001-01-01'
}

function getHabitArchivedDateKey(habit) {
  return timestampToDateKey(habit?.archivedAt)
}

function getScheduleForDate(habit, dateKey) {
  // AppContext normalizes and sorts scheduleHistory when data is loaded or edited.
  // Walking that small, ordered history avoids sorting it for every day in a streak scan.
  const history = Array.isArray(habit?.scheduleHistory) ? habit.scheduleHistory : []
  let days = Array.isArray(habit?.daysOfWeek) ? habit.daysOfWeek : []
  for (const revision of history) {
    if (!revision || !isDateKey(revision.effectiveFrom) || !Array.isArray(revision.daysOfWeek)) continue
    if (revision.effectiveFrom > dateKey) break
    days = revision.daysOfWeek
  }
  return days
}

export function isHabitScheduledOnDate(habit, dateKey) {
  if (!habit || !isDateKey(dateKey)) return false
  if (dateKey < getHabitCreatedDateKey(habit)) return false
  const archivedDateKey = getHabitArchivedDateKey(habit)
  if (archivedDateKey && dateKey > archivedDateKey) return false
  const days = getScheduleForDate(habit, dateKey)
  if (!Array.isArray(days) || days.length === 0) return false
  const [year, month, day] = dateKey.split('-').map(Number)
  const weekday = new Date(year, month - 1, day).getDay()
  return days.includes(weekday)
}

export function calculateHabitStreak(habit, logs, todayKey) {
  if (!habit || !Array.isArray(logs) || !isDateKey(todayKey)) return 0
  const logByDate = new Map()
  for (const log of logs) {
    if (log?.habitId === habit.id && isDateKey(log.date)) logByDate.set(log.date, log.status)
  }

  let streak = 0
  let cursor = todayKey
  const createdDateKey = getHabitCreatedDateKey(habit)
  const archivedDateKey = getHabitArchivedDateKey(habit)
  // A generous safety cap prevents corrupted data from causing an infinite loop.
  for (let i = 0; i < 3660 && cursor >= createdDateKey && (!archivedDateKey || cursor <= archivedDateKey); i += 1) {
    if (isHabitScheduledOnDate(habit, cursor)) {
      const status = logByDate.get(cursor)
      if (status === 'done') streak += 1
      else if (status === 'rest') {
        // A declared rest day is neutral and does not break the sequence.
      } else if (cursor !== todayKey) {
        break
      }
    }
    cursor = addDaysKey(cursor, -1)
  }
  return streak
}

export function getHabitStats(habit, logs, startKey, endKey, todayKey = endKey) {
  const stats = { scheduled: 0, completed: 0, rested: 0, missed: 0, percentage: 0 }
  if (!habit || !Array.isArray(logs) || !isDateKey(startKey) || !isDateKey(endKey)) return stats
  const logByDate = new Map()
  for (const log of logs) {
    if (log?.habitId === habit.id && isDateKey(log.date)) logByDate.set(log.date, log.status)
  }
  let cursor = startKey < getHabitCreatedDateKey(habit) ? getHabitCreatedDateKey(habit) : startKey
  const archivedDateKey = getHabitArchivedDateKey(habit)
  const effectiveEnd = archivedDateKey && archivedDateKey < endKey ? archivedDateKey : endKey
  for (let i = 0; i < 3660 && cursor <= effectiveEnd && cursor <= todayKey; i += 1) {
    if (isHabitScheduledOnDate(habit, cursor)) {
      const status = logByDate.get(cursor)
      if (status === 'rest') stats.rested += 1
      else {
        stats.scheduled += 1
        if (status === 'done') stats.completed += 1
        else stats.missed += 1
      }
    }
    cursor = addDaysKey(cursor, 1)
  }
  stats.percentage = stats.scheduled > 0 ? Math.round((stats.completed / stats.scheduled) * 100) : 0
  return stats
}

export function getDueHabitProgress(habits, logs, dateKey) {
  const due = (Array.isArray(habits) ? habits : []).filter((habit) =>
    habit.active && !habit.archivedAt && isHabitScheduledOnDate(habit, dateKey)
  )
  const logByHabit = new Map()
  for (const log of Array.isArray(logs) ? logs : []) {
    if (log?.date === dateKey) logByHabit.set(log.habitId, log.status)
  }
  const completed = due.filter((habit) => logByHabit.get(habit.id) === 'done').length
  const rested = due.filter((habit) => logByHabit.get(habit.id) === 'rest').length
  return { due: due.length, completed, rested, remaining: Math.max(0, due.length - completed - rested), percentage: due.length ? Math.round(((completed + rested) / due.length) * 100) : 0 }
}

export function canAddDailyPriority(priorities, dateKey, max = 3) {
  return Array.isArray(priorities) && isDateKey(dateKey) && Number.isInteger(max) && max > 0 &&
    priorities.filter((item) => item.date === dateKey).length < max
}
