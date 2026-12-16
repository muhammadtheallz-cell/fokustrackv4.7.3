import type { SavingsGoal, SavingsContribution, WishlistItem } from '../types'
export function getAllocatedSavingsTotal(contributions: SavingsContribution[]): number
export function getAvailableBalance(totalBalance: number, contributions: SavingsContribution[]): number
export function getBudgetStatus(spent: number, limit: number): { spent: number; limit: number; remaining: number; percent: number; enabled: boolean; warning: boolean; exceeded: boolean }
export function getSavingsTotals(goals: SavingsGoal[], contributions: SavingsContribution[]): { items: Array<SavingsGoal & { savedAmount: number; remaining: number; percent: number }>; total: number }
export function getWishlistCooldown(item: WishlistItem, now?: number): { eligible: boolean; remainingMs: number }
