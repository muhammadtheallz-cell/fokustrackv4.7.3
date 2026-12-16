import test from 'node:test'
import assert from 'node:assert/strict'
import { getAllocatedSavingsTotal, getAvailableBalance, getBudgetStatus, getSavingsTotals, getWishlistCooldown } from '../src/utils/finance.js'

test('budget status disables zero budgets and warns at eighty percent', () => {
  assert.equal(getBudgetStatus(12, 0).enabled, false)
  assert.deepEqual(getBudgetStatus(80, 100), { spent: 80, limit: 100, remaining: 20, percent: 80, enabled: true, warning: true, exceeded: false })
  assert.equal(getBudgetStatus(105, 100).exceeded, true)
})

test('internal savings allocations reduce available money only once', () => {
  const result = getSavingsTotals(
    [{ id: 'g1', name: 'Laptop', targetAmount: 1_000_000, createdAt: '2026-01-01' }],
    [
      { id: 's1', goalId: 'g1', amount: 100_000, date: '2026-12-01', createdAt: '2026-12-01T00:00:00Z' },
      { id: 's2', goalId: 'g1', amount: 50_000, date: '2026-12-02', createdAt: '2026-12-02T00:00:00Z' },
    ],
  )
  assert.equal(result.total, 150_000)
  assert.equal(result.items[0].percent, 15)
  assert.equal(result.items[0].remaining, 850_000)
  const cashFlowNet = 500_000
  const contributions = [
    { id: 's1', goalId: 'g1', amount: 100_000 },
    { id: 's2', goalId: 'g1', amount: 50_000 },
  ]
  const available = getAvailableBalance(cashFlowNet, contributions)
  assert.equal(available, 350_000)
  assert.equal(available + result.total, cashFlowNet)
})

test('wishlist wants require a full 72-hour cool-off; needs do not', () => {
  const item = { kind: 'want', cooldownUntil: '2026-12-18T12:00:00.000Z' }
  assert.equal(getWishlistCooldown(item, Date.parse('2026-12-17T12:00:00.000Z')).eligible, false)
  assert.equal(getWishlistCooldown(item, Date.parse('2026-12-18T12:00:00.000Z')).eligible, true)
  assert.equal(getWishlistCooldown({ kind: 'need' }, 0).eligible, true)
})


test('budget warning uses the true eighty-percent threshold before rounding', () => {
  assert.equal(getBudgetStatus(79, 100).warning, false)
  assert.equal(getBudgetStatus(80, 100).warning, true)
  assert.equal(getBudgetStatus(99, 100).exceeded, false)
})


test('returning part of a savings allocation increases available balance without changing ledger cash flow', () => {
  const goals = [{ id: 'g1', name: 'Laptop', targetAmount: 500_000, createdAt: '2026-01-01' }]
  const contributions = [
    { id: 's1', goalId: 'g1', amount: 300_000, date: '2026-12-01' },
    { id: 's2', goalId: 'g1', amount: -80_000, date: '2026-12-10' },
  ]
  const totals = getSavingsTotals(goals, contributions)
  assert.equal(totals.items[0].savedAmount, 220_000)
  assert.equal(totals.total, 220_000)
  assert.equal(getAllocatedSavingsTotal(contributions), 220_000)
  assert.equal(getAvailableBalance(400_000, contributions), 180_000)
})
