export function getBudgetStatus(spent, limit) {
  const safeSpent = Number.isFinite(spent) ? Math.max(0, spent) : 0
  const safeLimit = Number.isFinite(limit) ? Math.max(0, limit) : 0
  if (safeLimit === 0) return { spent: safeSpent, limit: 0, remaining: 0, percent: 0, enabled: false, warning: false, exceeded: false }
  const rawPercent = (safeSpent / safeLimit) * 100
  const percent = Math.round(rawPercent)
  return {
    spent: safeSpent,
    limit: safeLimit,
    remaining: safeLimit - safeSpent,
    percent,
    enabled: true,
    warning: safeSpent >= safeLimit * 0.8 && safeSpent < safeLimit,
    exceeded: safeSpent >= safeLimit,
  }
}

export function getAllocatedSavingsTotal(contributions) {
  const byGoal = new Map()
  for (const contribution of Array.isArray(contributions) ? contributions : []) {
    if (!contribution || typeof contribution.goalId !== 'string' || !Number.isSafeInteger(contribution.amount)) continue
    const next = (byGoal.get(contribution.goalId) || 0) + contribution.amount
    byGoal.set(contribution.goalId, Number.isSafeInteger(next) ? next : Number.MAX_SAFE_INTEGER)
  }
  let total = 0
  for (const amount of byGoal.values()) {
    const next = total + Math.max(0, amount)
    total = Number.isSafeInteger(next) ? next : Number.MAX_SAFE_INTEGER
  }
  return total
}

export function getAvailableBalance(totalBalance, contributions) {
  const safeBalance = Number.isFinite(totalBalance) ? totalBalance : 0
  return safeBalance - getAllocatedSavingsTotal(contributions)
}

export function getSavingsTotals(goals, contributions) {
  const byGoal = new Map()
  for (const contribution of Array.isArray(contributions) ? contributions : []) {
    if (!contribution || typeof contribution.goalId !== 'string' || !Number.isSafeInteger(contribution.amount)) continue
    const next = (byGoal.get(contribution.goalId) || 0) + contribution.amount
    byGoal.set(contribution.goalId, Number.isSafeInteger(next) ? next : Number.MAX_SAFE_INTEGER)
  }
  const items = (Array.isArray(goals) ? goals : []).map((goal) => {
    const saved = Math.max(0, byGoal.get(goal.id) || 0)
    const target = Number.isSafeInteger(goal.targetAmount) && goal.targetAmount > 0 ? goal.targetAmount : 0
    return { ...goal, savedAmount: saved, remaining: Math.max(0, target - saved), percent: target ? Math.min(100, Math.round(saved / target * 100)) : 0 }
  })
  return { items, total: getAllocatedSavingsTotal(contributions) }
}

export function getWishlistCooldown(item, now = Date.now()) {
  if (!item || item.kind !== 'want' || !item.cooldownUntil) return { eligible: true, remainingMs: 0 }
  const remainingMs = Math.max(0, Date.parse(item.cooldownUntil) - now)
  return { eligible: remainingMs === 0, remainingMs }
}
