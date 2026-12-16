import { useEffect, useMemo, useRef, useState } from 'react'
import { useApp } from '../../context/AppContext'
import type { PriorityImportance, SavingsGoal, TransactionCategory, TransactionItem, TransactionType, WishlistItem } from '../../types'
import { formatMonthYear, formatShortDate, getLastNDaysKeys } from '../../utils/date'
import { getWeekRange } from '../../utils/discipline.js'
import { getBudgetStatus, getSavingsTotals, getWishlistCooldown } from '../../utils/finance.js'
import { formatRupiah } from '../../utils/currency'
import { aggregateTransactionsForDays } from '../../utils/appMetrics.js'
import Icon from '../../components/ui/Icon'
import Modal from '../../components/ui/Modal'

const EXPENSE_CATEGORIES: TransactionCategory[] = [
  'Makan & Minum',
  'Transportasi',
  'Tagihan',
  'Belanja',
  'Hiburan',
  'Lainnya',
]

const INCOME_CATEGORIES: TransactionCategory[] = ['Gaji & Bonus', 'Tabungan', 'Lainnya']

function BudgetStatusRow({ label, spent, status, hidden = false }: { label: string; spent: number; status: ReturnType<typeof getBudgetStatus>; hidden?: boolean }) {
  return (
    <div className="budget-status-row">
      <div className="review-line">
        <span>{label}</span>
        <strong>{status.enabled ? `${status.percent}% · ${hidden ? '••••' : formatRupiah(spent)}` : `${hidden ? '••••' : formatRupiah(spent)} · tanpa batas`}</strong>
      </div>
      {status.enabled && <div className="progress-track"><span className={status.exceeded ? 'over-budget' : status.warning ? 'near-budget' : ''} style={{ width: `${Math.min(100, status.percent)}%` }} /></div>}
      {status.enabled && <p className="summary-caption">{status.exceeded ? `Melebihi batas ${hidden ? '••••' : formatRupiah(Math.abs(status.remaining))}` : status.warning ? `Mendekati batas · tersisa ${hidden ? '••••' : formatRupiah(status.remaining)}` : `Tersisa ${hidden ? '••••' : formatRupiah(status.remaining)}`}</p>}
    </div>
  )
}

export default function FinancePage() {
  const {
    todayKey,
    transactions,
    addTransaction,
    deleteTransaction,
    updateTransaction,
    totalBalance,
    monthIncome,
    monthExpense,
    todayExpense,
    availableBalance,
    totalAllocatedSavings,
    settings,
    updateSettings,
    budgetSettings,
    updateBudgetSettings,
    savingsGoals,
    savingsContributions,
    addSavingsGoal,
    updateSavingsGoal,
    deleteSavingsGoal,
    allocateSavings,
    withdrawSavings,
    wishlistItems,
    addWishlistItem,
    updateWishlistItem,
    deleteWishlistItem,
    markWishlistPurchased,
    exportBackupJson,
    importBackupJson,
    resetStreakOnly,
    resetAllData,
    loadSampleData,
  } = useApp()

  const [txModalOpen, setTxModalOpen] = useState(false)
  const [backupModalOpen, setBackupModalOpen] = useState(false)
  const [financeMode, setFinanceMode] = useState<'overview' | 'planning'>('overview')
  const [editingTransaction, setEditingTransaction] = useState<TransactionItem | null>(null)
  const [filterType, setFilterType] = useState<'all' | TransactionType>('all')
  const [searchTerm, setSearchTerm] = useState('')
  const [filterCategory, setFilterCategory] = useState<'all' | TransactionCategory>('all')
  const [periodFilter, setPeriodFilter] = useState<'all' | 'week' | 'month'>('all')
  const [visibleTransactionLimit, setVisibleTransactionLimit] = useState(50)

  const [txType, setTxType] = useState<TransactionType>('expense')
  const [txTitle, setTxTitle] = useState('')
  const [txAmount, setTxAmount] = useState('')
  const [txCategory, setTxCategory] = useState<TransactionCategory>('Makan & Minum')
  const [txDate, setTxDate] = useState(todayKey)
  const [spendingKind, setSpendingKind] = useState<'mandatory' | 'additional' | 'want' | 'unclassified'>('mandatory')

  const [dailyLimitInput, setDailyLimitInput] = useState(String(settings.dailyBudgetLimit))
  const [weeklyLimitInput, setWeeklyLimitInput] = useState(String(budgetSettings.weeklyLimit))
  const [monthlyLimitInput, setMonthlyLimitInput] = useState(String(budgetSettings.monthlyLimit))
  const [categoryLimitInputs, setCategoryLimitInputs] = useState<Partial<Record<TransactionCategory, string>>>(() => Object.fromEntries(Object.entries(budgetSettings.categoryLimits).map(([key, value]) => [key, String(value)])))
  const [financeMessage, setFinanceMessage] = useState('')

  const [goalName, setGoalName] = useState('')
  const [goalTarget, setGoalTarget] = useState('')
  const [goalDeadline, setGoalDeadline] = useState('')
  const [editingGoal, setEditingGoal] = useState<SavingsGoal | null>(null)
  const [allocationGoalId, setAllocationGoalId] = useState('')
  const [allocationAmount, setAllocationAmount] = useState('')
  const [withdrawGoalId, setWithdrawGoalId] = useState('')
  const [withdrawAmount, setWithdrawAmount] = useState('')
  const [wishlistName, setWishlistName] = useState('')
  const [wishlistPrice, setWishlistPrice] = useState('')
  const [wishlistPriority, setWishlistPriority] = useState<PriorityImportance>('medium')
  const [wishlistReason, setWishlistReason] = useState('')
  const [wishlistKind, setWishlistKind] = useState<'need' | 'want'>('want')
  const [wishlistDate, setWishlistDate] = useState('')
  const [editingWishlist, setEditingWishlist] = useState<WishlistItem | null>(null)

  const [backupStatus, setBackupStatus] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  // Keep editable budget fields in sync after backup restore or external tab changes.
  useEffect(() => {
    setDailyLimitInput(String(settings.dailyBudgetLimit))
    setWeeklyLimitInput(String(budgetSettings.weeklyLimit))
    setMonthlyLimitInput(String(budgetSettings.monthlyLimit))
    setCategoryLimitInputs(Object.fromEntries(Object.entries(budgetSettings.categoryLimits).map(([key, value]) => [key, String(value)])))
  }, [settings.dailyBudgetLimit, budgetSettings])

  const last7Days = useMemo(() => getLastNDaysKeys(7), [todayKey])

  const chartData = useMemo(
    () => aggregateTransactionsForDays(transactions, last7Days),
    [last7Days, transactions],
  )

  const weekRange = getWeekRange(todayKey)
  const weekExpense = transactions.filter((item) => item.type === 'expense' && item.date >= weekRange.start && item.date <= todayKey)
    .reduce((sum, item) => sum + item.amount, 0)
  const categorySpentThisMonth = transactions.filter((item) => item.type === 'expense' && item.date.startsWith(todayKey.slice(0, 7)))
    .reduce<Record<string, number>>((sum, item) => { sum[item.category] = (sum[item.category] || 0) + item.amount; return sum }, {})
  const monthlyExpenseByClass = transactions.filter((item) => item.type === 'expense' && item.date.startsWith(todayKey.slice(0, 7)))
    .reduce<Record<'mandatory' | 'additional' | 'want' | 'unclassified', number>>((sum, item) => {
      const key = item.spendingKind ?? 'unclassified'
      sum[key] += item.amount
      return sum
    }, { mandatory: 0, additional: 0, want: 0, unclassified: 0 })
  const monthlySavingsAllocated = savingsContributions.filter((entry) => entry.date.startsWith(todayKey.slice(0, 7))).reduce((sum, entry) => sum + entry.amount, 0)
  const weeklyBudgetStatus = getBudgetStatus(weekExpense, budgetSettings.weeklyLimit)
  const monthlyBudgetStatus = getBudgetStatus(monthExpense, budgetSettings.monthlyLimit)
  const savingsSummary = getSavingsTotals(savingsGoals, savingsContributions)

  const filteredTransactions = useMemo(() => {
    return transactions
      .filter((t) => filterType === 'all' || t.type === filterType)
      .filter((t) => filterCategory === 'all' || t.category === filterCategory)
      .filter((t) => !searchTerm.trim() || `${t.title} ${t.category} ${t.notes ?? ''}`.toLowerCase().includes(searchTerm.trim().toLowerCase()))
      .filter((t) => periodFilter === 'all' || (periodFilter === 'week' ? t.date >= weekRange.start && t.date <= todayKey : t.date.startsWith(todayKey.slice(0, 7))))
      .sort((a, b) => b.date.localeCompare(a.date) || b.createdAt.localeCompare(a.createdAt))
  }, [transactions, filterType, filterCategory, searchTerm, periodFilter, weekRange.start, todayKey])
  const visibleTransactions = filteredTransactions.slice(0, visibleTransactionLimit)

  function openNewTx(type: TransactionType) {
    setEditingTransaction(null)
    setTxType(type)
    setTxCategory(type === 'expense' ? 'Makan & Minum' : 'Gaji & Bonus')
    setTxTitle('')
    setTxAmount('')
    setTxDate(todayKey)
    setSpendingKind('mandatory')
    setTxModalOpen(true)
  }

  function openEditTx(item: TransactionItem) {
    setEditingTransaction(item)
    setTxType(item.type)
    setTxCategory(item.category)
    setTxTitle(item.title)
    setTxAmount(String(item.amount))
    setTxDate(item.date)
    setSpendingKind(item.spendingKind ?? 'unclassified')
    setTxModalOpen(true)
  }

  function handleAddTransaction(e: React.FormEvent) {
    e.preventDefault()
    const amountNum = Number(txAmount)
    if (!txTitle.trim() || txTitle.trim().length > 120 || !Number.isSafeInteger(amountNum) || amountNum <= 0 || !txDate) return
    const payload = {
      title: txTitle.trim(), amount: amountNum, type: txType, category: txCategory, date: txDate,
      spendingKind: txType === 'expense' && spendingKind !== 'unclassified' ? spendingKind : undefined,
    }
    if (editingTransaction) updateTransaction(editingTransaction.id, payload)
    else addTransaction(payload)
    setTxModalOpen(false)
    setEditingTransaction(null)
  }

  function saveBudgetSettings(event: React.FormEvent) {
    event.preventDefault()
    const daily = Number(dailyLimitInput)
    const weekly = Number(weeklyLimitInput)
    const monthly = Number(monthlyLimitInput)
    const categoryLimits: Partial<Record<TransactionCategory, number>> = {}
    for (const category of EXPENSE_CATEGORIES) {
      const raw = categoryLimitInputs[category]
      if (raw === undefined || raw.trim() === '') continue
      const value = Number(raw)
      if (!Number.isSafeInteger(value) || value < 0) {
        setFinanceMessage(`Anggaran kategori ${category} harus berupa angka bulat positif atau 0.`)
        return
      }
      if (value > 0) categoryLimits[category] = value
    }
    if (![daily, weekly, monthly].every((value) => Number.isSafeInteger(value) && value >= 0)) {
      setFinanceMessage('Anggaran harus berupa angka bulat positif atau 0.')
      return
    }
    updateSettings({ dailyBudgetLimit: daily })
    updateBudgetSettings({ weeklyLimit: weekly, monthlyLimit: monthly, categoryLimits })
    setFinanceMessage('Pengaturan anggaran tersimpan.')
  }

  function saveGoal(event: React.FormEvent) {
    event.preventDefault()
    const amount = Number(goalTarget)
    if (!goalName.trim() || !Number.isSafeInteger(amount) || amount <= 0) {
      setFinanceMessage('Nama dan target tabungan yang valid wajib diisi.')
      return
    }
    const payload = { name: goalName.trim(), targetAmount: amount, deadline: goalDeadline || undefined }
    if (editingGoal) updateSavingsGoal(editingGoal.id, payload)
    else addSavingsGoal(payload)
    setGoalName('')
    setGoalTarget('')
    setGoalDeadline('')
    setEditingGoal(null)
    setFinanceMessage('Target tabungan tersimpan.')
  }

  function editGoal(goal: SavingsGoal) {
    setEditingGoal(goal)
    setGoalName(goal.name)
    setGoalTarget(String(goal.targetAmount))
    setGoalDeadline(goal.deadline ?? '')
  }

  function submitAllocation(goalId: string) {
    const amount = Number(allocationAmount)
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      setFinanceMessage('Nominal alokasi harus angka bulat positif.')
      return
    }
    const ok = allocateSavings(goalId, amount)
    setFinanceMessage(ok ? 'Alokasi tabungan berhasil dipindahkan dari saldo tersedia. Tidak dibuat transaksi baru.' : 'Saldo tersedia tidak cukup atau nominal tidak valid.')
    if (ok) { setAllocationAmount(''); setAllocationGoalId('') }
  }

  function submitWithdrawal(goalId: string) {
    const amount = Number(withdrawAmount)
    if (!Number.isSafeInteger(amount) || amount <= 0) {
      setFinanceMessage('Nominal pengembalian harus angka bulat positif.')
      return
    }
    const ok = withdrawSavings(goalId, amount)
    setFinanceMessage(ok
      ? 'Dana berhasil dikembalikan ke saldo tersedia. Tidak dibuat transaksi pemasukan.'
      : 'Nominal melebihi alokasi target atau data tidak valid.')
    if (ok) { setWithdrawAmount(''); setWithdrawGoalId('') }
  }

  function saveWishlist(event: React.FormEvent) {
    event.preventDefault()
    const amount = Number(wishlistPrice)
    if (!wishlistName.trim() || !Number.isSafeInteger(amount) || amount <= 0) {
      setFinanceMessage('Nama barang dan estimasi harga harus diisi dengan benar.')
      return
    }
    const payload = {
      name: wishlistName.trim(), estimatedPrice: amount, priority: wishlistPriority,
      reason: wishlistReason.trim(), kind: wishlistKind, targetDate: wishlistDate || undefined,
    }
    if (editingWishlist) updateWishlistItem(editingWishlist.id, payload)
    else addWishlistItem(payload)
    setWishlistName(''); setWishlistPrice(''); setWishlistReason(''); setWishlistDate('')
    setEditingWishlist(null)
    setFinanceMessage(wishlistKind === 'want' && !editingWishlist ? 'Wishlist tersimpan. Jeda keputusan 72 jam dimulai sekarang.' : 'Wishlist tersimpan.')
  }

  function editWish(item: WishlistItem) {
    setEditingWishlist(item)
    setWishlistName(item.name); setWishlistPrice(String(item.estimatedPrice)); setWishlistReason(item.reason)
    setWishlistPriority(item.priority); setWishlistKind(item.kind); setWishlistDate(item.targetDate ?? '')
  }

  function confirmWishlistPurchase(item: WishlistItem) {
    const cooldown = getWishlistCooldown(item)
    if (!cooldown.eligible) {
      const confirmEarly = window.confirm('Jeda 72 jam belum selesai. Tetap tandai sebagai sudah dibeli? Keputusan tetap di tanganmu.')
      if (!confirmEarly) return
      markWishlistPurchased(item.id, true)
      return
    }
    markWishlistPurchased(item.id)
  }

  function handleDownloadBackup() {
    const json = exportBackupJson()
    const blob = new Blob([json], { type: 'application/json' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `fokustrack-backup-${todayKey}.json`
    a.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
    setBackupStatus('File backup JSON berhasil diunduh.')
  }

  function handleRestoreFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const confirmed = window.confirm('Pemulihan backup akan mengganti data FokusTrack yang sedang tersimpan di perangkat ini. Unduh backup data saat ini terlebih dahulu bila masih diperlukan. Lanjutkan?')
    if (!confirmed) {
      e.target.value = ''
      return
    }
    if (file.size > 10_000_000) {
      setBackupStatus('File terlalu besar. Maksimal ukuran backup adalah 10 MB.')
      e.target.value = ''
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      const ok = importBackupJson(String(reader.result || ''))
      setBackupStatus(ok ? 'Data berhasil dipulihkan!' : 'Format file JSON tidak valid atau tidak sesuai skema.')
      e.target.value = ''
    }
    reader.onerror = () => {
      setBackupStatus('File tidak dapat dibaca. Coba pilih file backup lain.')
      e.target.value = ''
    }
    reader.readAsText(file)
  }


  return (
    <div className="page-stack">
      <section className="page-heading">
        <div>
          <p className="eyebrow">PERSONAL FINANCE</p>
          <h1>
            Dompet <span className="gradient-text">&amp; tabungan.</span>
          </h1>
          <p className="heading-subtitle">Kendali penuh atas arus kas harianmu.</p>
        </div>
        <div className="inline-actions">
          <button
            className="icon-button"
            onClick={() => updateSettings({ hideBalance: !settings.hideBalance })}
            aria-label={settings.hideBalance ? 'Tampilkan saldo' : 'Sembunyikan saldo'}
            title="Mode privasi saldo"
          >
            <Icon name={settings.hideBalance ? 'eye-off' : 'eye'} size={18} />
          </button>
          <button
            className="icon-button"
            onClick={() => {
              setBackupStatus(null)
              setBackupModalOpen(true)
            }}
            aria-label="Backup, restore, dan reset data"
            title="Pengaturan Data & Reset"
          >
            <Icon name="sliders" size={18} />
          </button>
        </div>
      </section>

      <div className="routine-tabs finance-tabs" role="tablist" aria-label="Bagian keuangan">
        <button type="button" className={`routine-tab ${financeMode === 'overview' ? 'active' : ''}`} aria-selected={financeMode === 'overview'} onClick={() => setFinanceMode('overview')}>Ringkasan</button>
        <button type="button" className={`routine-tab ${financeMode === 'planning' ? 'active' : ''}`} aria-selected={financeMode === 'planning'} onClick={() => setFinanceMode('planning')}>Anggaran &amp; rencana</button>
      </div>

      {financeMode === 'overview' && <>
      <section className="finance-hero">
        <div className="finance-hero-top">
          <span className="card-kicker">TOTAL SALDO &amp; TABUNGAN</span>
          <span className="finance-period">{formatMonthYear()}</span>
        </div>
        <div className="finance-balance">
          <span>{settings.hideBalance ? 'Rp ••••••••' : formatRupiah(availableBalance)}</span>
        </div>
        <p>
          Saldo tersedia setelah alokasi tabungan · tersimpan internal {settings.hideBalance ? '••••' : formatRupiah(totalAllocatedSavings)}
        </p>
        <div className="hero-action-row">
          <button className="hero-glass-btn" onClick={() => openNewTx('expense')}>
            <Icon name="arrow-up-right" size={15} /> Catat Pengeluaran
          </button>
          <button className="hero-glass-btn mint-glass" onClick={() => openNewTx('income')}>
            <Icon name="arrow-down-left" size={15} /> Catat Pemasukan
          </button>
        </div>
        <div className="finance-hero-decoration">
          <span />
          <span />
          <span />
        </div>
      </section>

      <section className="summary-grid finance-summary-grid">
        <article className="surface-card summary-card">
          <div className="card-top">
            <span className="summary-icon coral">
              <Icon name="arrow-up-right" size={18} />
            </span>
            <span className="card-kicker">PENGELUARAN</span>
          </div>
          <div className="summary-value compact">
            {settings.hideBalance ? 'Rp ••••••' : formatRupiah(monthExpense, true)}
          </div>
          <p className="summary-caption">Bulan ini</p>
        </article>
        <article className="surface-card summary-card">
          <div className="card-top">
            <span className="summary-icon mint">
              <Icon name="arrow-down-left" size={18} />
            </span>
            <span className="card-kicker">PEMASUKAN</span>
          </div>
          <div className="summary-value compact">
            {settings.hideBalance ? 'Rp ••••••' : formatRupiah(monthIncome, true)}
          </div>
          <p className="summary-caption">Bulan ini</p>
        </article>
      </section>

      <section className="section-block">
        <div className="section-heading">
          <div>
            <p className="eyebrow">OVERVIEW 7 HARI</p>
            <h2>Arus keuangan</h2>
          </div>
          <span className="muted-pill">Masuk vs Keluar</span>
        </div>
        <div className="surface-card chart-placeholder">
          <div className="chart-bars dynamic-bars" aria-label="Grafik arus kas 7 hari terakhir">
            {chartData.daily.map((d) => {
              const incHeight = d.income > 0 ? Math.max(6, Math.round((d.income / chartData.maxVal) * 100)) : 0
              const expHeight = d.expense > 0 ? Math.max(6, Math.round((d.expense / chartData.maxVal) * 100)) : 0
              return (
                <div
                  key={d.dayKey}
                  className="bar-group"
                  title={`${formatShortDate(d.dayKey)}: +${formatRupiah(d.income)} / -${formatRupiah(d.expense)}`}
                >
                  <div className="bar-pair">
                    <span className="bar-col income-bar" style={{ height: `${incHeight}%` }} />
                    <span className="bar-col expense-bar" style={{ height: `${expHeight}%` }} />
                  </div>
                  <span className="bar-day">{d.label}</span>
                </div>
              )
            })}
          </div>
          <div className="chart-caption">
            <span className="chart-legend-inline">
              <i className="dot-inc" /> Pemasukan &nbsp;&nbsp; <i className="dot-exp" /> Pengeluaran
            </span>
            <Icon name="chart" size={17} />
          </div>
        </div>
      </section>

      <section className="section-block">
        <div className="section-heading">
          <div>
            <p className="eyebrow">TRANSACTION LOG</p>
            <h2>Transaksi terbaru</h2>
          </div>
          <div className="filter-pills">
            {(['all', 'expense', 'income'] as const).map((f) => (
              <button
                key={f}
                className={`mini-filter ${filterType === f ? 'active' : ''}`}
                onClick={() => { setFilterType(f); setVisibleTransactionLimit(50) }}
              >
                {f === 'all' ? 'Semua' : f === 'expense' ? 'Keluar' : 'Masuk'}
              </button>
            ))}
          </div>
        </div>

        <div className="finance-filters">
          <input className="text-input" type="search" value={searchTerm} onChange={(event) => { setSearchTerm(event.target.value); setVisibleTransactionLimit(50) }} placeholder="Cari transaksi..." aria-label="Cari transaksi" />
          <select className="text-input" value={filterCategory} onChange={(event) => { setFilterCategory(event.target.value as 'all' | TransactionCategory); setVisibleTransactionLimit(50) }} aria-label="Filter kategori"><option value="all">Semua kategori</option>{EXPENSE_CATEGORIES.concat(['Gaji & Bonus', 'Tabungan']).map((category) => <option key={category} value={category}>{category}</option>)}</select>
          <select className="text-input" value={periodFilter} onChange={(event) => { setPeriodFilter(event.target.value as 'all' | 'week' | 'month'); setVisibleTransactionLimit(50) }} aria-label="Filter periode"><option value="all">Semua periode</option><option value="week">Minggu ini</option><option value="month">Bulan ini</option></select>
        </div>
        {filteredTransactions.length === 0 ? (
          <div className="surface-card transaction-empty">
            <span className="transaction-empty-icon">
              <Icon name="receipt" size={22} />
            </span>
            <h3>Belum ada catatan</h3>
            <p>Mulai catat pemasukan atau pengeluaran harianmu untuk memantau kesehatan keuangan.</p>
            <button className="primary-button" onClick={() => openNewTx('expense')}>
              <Icon name="plus" size={16} /> Catat Transaksi
            </button>
          </div>
        ) : (
          <div className="item-list">
            {visibleTransactions.map((tx) => (
              <div key={tx.id} className="surface-card task-row">
                <span className={`summary-icon ${tx.type === 'income' ? 'mint' : 'coral'}`}>
                  <Icon name={tx.type === 'income' ? 'arrow-down-left' : 'arrow-up-right'} size={17} />
                </span>
                <div className="task-info">
                  <div className="task-title-line">
                    <span className="task-title">{tx.title}</span>
                    <span className={`tx-amount ${tx.type === 'income' ? 'text-mint' : 'text-coral'}`}>
                      {settings.hideBalance
                        ? '••••'
                        : `${tx.type === 'income' ? '+' : '-'}${formatRupiah(tx.amount)}`}
                    </span>
                  </div>
                  <div className="task-meta">
                    <span className="category-tag">{tx.category}</span>
                    {tx.type === 'expense' && <span className="category-tag">{tx.spendingKind === 'want' ? 'Keinginan' : tx.spendingKind === 'additional' ? 'Kebutuhan tambahan' : tx.spendingKind === 'mandatory' ? 'Kebutuhan wajib' : 'Belum diklasifikasi'}</span>}
                    <span>{formatShortDate(tx.date)}</span>
                  </div>
                </div>
                <div className="priority-actions">
                  <button className="ghost-icon-btn" onClick={() => openEditTx(tx)} aria-label="Edit transaksi" title="Edit"><Icon name="edit" size={15} /></button>
                  <button className="ghost-icon-btn" onClick={() => { if (window.confirm(`Hapus transaksi "${tx.title}"? Saldo akan dihitung ulang.`)) deleteTransaction(tx.id) }} aria-label="Hapus transaksi" title="Hapus"><Icon name="trash" size={15} /></button>
                </div>
              </div>
            ))}
          </div>
        )}
        {visibleTransactionLimit < filteredTransactions.length && (
          <button type="button" className="secondary-button full-width" onClick={() => setVisibleTransactionLimit((limit) => limit + 50)}>
            Muat 50 transaksi berikutnya ({filteredTransactions.length - visibleTransactionLimit} tersisa)
          </button>
        )}
      </section>

      </>}

      {financeMode === 'planning' && <>
        <section className="surface-card routine-progress-card">
          <p className="eyebrow">SMART FINANCE</p><h2>Anggaran, tabungan, dan rencana pembelian</h2>
          <p className="summary-caption">Perpindahan ke tabungan internal tidak membuat pemasukan/pengeluaran baru. Total saldo bersih tetap sama; hanya saldo tersedia yang berubah.</p>
        </section>

        <section className="section-block">
          <div className="section-heading"><div><p className="eyebrow">BUDGET CONTROL</p><h2>Batas anggaran</h2></div></div>
          <form className="surface-card form-stack routine-form" onSubmit={saveBudgetSettings}>
            <div className="form-row-2"><label className="field-label"><span>Harian (Rp)</span><input type="number" min="0" step="1000" className="text-input" value={dailyLimitInput} onChange={(event) => setDailyLimitInput(event.target.value)} /></label><label className="field-label"><span>Mingguan (Rp)</span><input type="number" min="0" step="1000" className="text-input" value={weeklyLimitInput} onChange={(event) => setWeeklyLimitInput(event.target.value)} /></label></div>
            <label className="field-label"><span>Bulanan (Rp)</span><input type="number" min="0" step="1000" className="text-input" value={monthlyLimitInput} onChange={(event) => setMonthlyLimitInput(event.target.value)} /></label>
            <div className="section-heading"><strong>Anggaran per kategori per bulan</strong><span className="summary-caption">Kosong / 0 = nonaktif</span></div>
            <div className="budget-category-grid">{EXPENSE_CATEGORIES.map((category) => <label className="field-label" key={category}><span>{category}</span><input type="number" min="0" step="1000" className="text-input" placeholder="Nonaktif" value={categoryLimitInputs[category] ?? ''} onChange={(event) => setCategoryLimitInputs((old) => ({ ...old, [category]: event.target.value }))} /></label>)}</div>
            <button className="primary-button full-width" type="submit"><Icon name="check" size={15} /> Simpan anggaran</button>
          </form>
          <div className="surface-card review-list budget-status-list">
            <BudgetStatusRow label="Hari ini" spent={todayExpense} status={getBudgetStatus(todayExpense, settings.dailyBudgetLimit)} hidden={settings.hideBalance} />
            <BudgetStatusRow label="Minggu ini" spent={weekExpense} status={weeklyBudgetStatus} hidden={settings.hideBalance} />
            <BudgetStatusRow label="Bulan ini" spent={monthExpense} status={monthlyBudgetStatus} hidden={settings.hideBalance} />
            {EXPENSE_CATEGORIES.filter((category) => (budgetSettings.categoryLimits[category] ?? 0) > 0).map((category) => <BudgetStatusRow key={category} label={category} spent={categorySpentThisMonth[category] || 0} status={getBudgetStatus(categorySpentThisMonth[category] || 0, budgetSettings.categoryLimits[category] || 0)} hidden={settings.hideBalance} />)}
          </div>
          <div className="surface-card routine-progress-card finance-category-chart">
            <div className="section-heading"><div><p className="eyebrow">MONTHLY COMPARISON</p><h3>Pengeluaran per kategori</h3></div></div>
            {Object.keys(categorySpentThisMonth).length === 0 ? <p className="summary-caption">Belum ada pengeluaran bulan ini.</p> : Object.entries(categorySpentThisMonth).sort((a, b) => b[1] - a[1]).map(([category, amount]) => {
              const max = Math.max(1, ...Object.values(categorySpentThisMonth))
              return <div className="category-bar-row" key={category}><div className="review-line"><span>{category}</span><strong>{settings.hideBalance ? '••••' : formatRupiah(amount)}</strong></div><div className="progress-track slim"><span style={{ width: `${Math.max(2, amount / max * 100)}%` }} /></div></div>
            })}
          </div>
        </section>

        <section className="section-block">
          <div className="section-heading"><div><p className="eyebrow">SPENDING CLASSIFICATION</p><h2>Kebutuhan, keinginan, tabungan</h2></div><span className="muted-pill">Bulan ini</span></div>
          <div className="surface-card review-list">
            <div className="review-line"><span>Kebutuhan wajib</span><strong>{settings.hideBalance ? '••••' : formatRupiah(monthlyExpenseByClass.mandatory)}</strong></div>
            <div className="review-line"><span>Kebutuhan tambahan</span><strong>{settings.hideBalance ? '••••' : formatRupiah(monthlyExpenseByClass.additional)}</strong></div>
            <div className="review-line"><span>Keinginan</span><strong>{settings.hideBalance ? '••••' : formatRupiah(monthlyExpenseByClass.want)}</strong></div>
            {monthlyExpenseByClass.unclassified > 0 && <div className="review-line"><span>Belum diklasifikasi (data lama)</span><strong>{settings.hideBalance ? '••••' : formatRupiah(monthlyExpenseByClass.unclassified)}</strong></div>}
            <div className="review-line"><span>Perubahan alokasi tabungan bulan ini</span><strong>{settings.hideBalance ? '••••' : formatRupiah(monthlySavingsAllocated)}</strong></div>
          </div>
        </section>

        <section className="section-block">
          <div className="section-heading"><div><p className="eyebrow">SAVINGS GOALS</p><h2>Target tabungan</h2></div><span className="muted-pill">Teralokasi {settings.hideBalance ? '••••' : formatRupiah(totalAllocatedSavings)}</span></div>
          <div className="surface-card routine-progress-card"><div className="review-line"><span>Saldo bersih tercatat</span><strong>{settings.hideBalance ? '••••' : formatRupiah(totalBalance)}</strong></div><div className="review-line"><span>Saldo tersedia</span><strong>{settings.hideBalance ? '••••' : formatRupiah(availableBalance)}</strong></div><div className="review-line"><span>Alokasi tabungan</span><strong>{settings.hideBalance ? '••••' : formatRupiah(savingsSummary.total)}</strong></div></div>
          <form className="surface-card form-stack routine-form" onSubmit={saveGoal}>
            <strong>{editingGoal ? 'Edit target' : 'Buat target baru'}</strong>
            <label className="field-label"><span>Nama tujuan</span><input className="text-input" maxLength={100} value={goalName} onChange={(event) => setGoalName(event.target.value)} placeholder="Contoh: Laptop untuk belajar" required /></label>
            <div className="form-row-2"><label className="field-label"><span>Nominal target (Rp)</span><input className="text-input" type="number" min="1" step="1000" value={goalTarget} onChange={(event) => setGoalTarget(event.target.value)} required /></label><label className="field-label"><span>Tenggat (opsional)</span><input className="text-input" type="date" value={goalDeadline} onChange={(event) => setGoalDeadline(event.target.value)} /></label></div>
            <div className="planner-template-row"><button className="primary-button" type="submit">{editingGoal ? 'Simpan perubahan' : 'Tambah target'}</button>{editingGoal && <button className="secondary-button" type="button" onClick={() => { setEditingGoal(null); setGoalName(''); setGoalTarget(''); setGoalDeadline('') }}>Batal edit</button>}</div>
          </form>
          {savingsSummary.items.length === 0 ? <div className="surface-card transaction-empty"><h3>Belum ada target tabungan</h3><p>Buat tujuan dan alokasikan sebagian saldo tersedia ke dalamnya.</p></div> : <div className="item-list">{savingsSummary.items.map((goal) => <article className="surface-card habit-card" key={goal.id}>
            <div className="habit-card-top"><div className="habit-card-title"><strong>{goal.name}</strong><span>{goal.deadline ? `Target ${formatShortDate(goal.deadline)}` : 'Tanpa tenggat'}</span></div><div className="priority-actions"><button className="ghost-icon-btn" title="Edit" onClick={() => editGoal(goal)}><Icon name="edit" size={15} /></button><button className="ghost-icon-btn" title="Hapus target dan kembalikan alokasi ke saldo tersedia" onClick={() => { if (window.confirm(`Hapus target ${goal.name}? Alokasi internalnya akan kembali ke saldo tersedia.`)) deleteSavingsGoal(goal.id) }}><Icon name="trash" size={15} /></button></div></div>
            <div className="habit-meta-row"><strong>{settings.hideBalance ? '••••' : formatRupiah(goal.savedAmount)}</strong><span>{goal.percent}% · sisa {settings.hideBalance ? '••••' : formatRupiah(goal.remaining)}</span></div><div className="progress-track"><span style={{ width: `${goal.percent}%` }} /></div>
            <div className="form-row-2"><input className="text-input" type="number" min="1" step="1000" placeholder="Alokasi (Rp)" value={allocationGoalId === goal.id ? allocationAmount : ''} onChange={(event) => { setAllocationGoalId(goal.id); setAllocationAmount(event.target.value) }} /><button className="secondary-button" type="button" onClick={() => submitAllocation(goal.id)}>Alokasikan</button></div>
            <div className="form-row-2"><input className="text-input" type="number" min="1" step="1000" placeholder="Kembalikan ke saldo (Rp)" value={withdrawGoalId === goal.id ? withdrawAmount : ''} onChange={(event) => { setWithdrawGoalId(goal.id); setWithdrawAmount(event.target.value) }} /><button className="secondary-button" type="button" onClick={() => submitWithdrawal(goal.id)} disabled={goal.savedAmount <= 0}>Kembalikan</button></div>
          </article>)}</div>}
        </section>

        <section className="section-block">
          <div className="section-heading"><div><p className="eyebrow">WISHLIST &amp; PURCHASE PLANNING</p><h2>Daftar rencana pembelian</h2></div></div>
          <form className="surface-card form-stack routine-form" onSubmit={saveWishlist}>
            <strong>{editingWishlist ? 'Edit barang' : 'Tambah barang'}</strong>
            <p className="summary-caption">Menandai barang sudah dibeli hanya mengubah status wishlist, bukan mencatat transaksi. Catat pengeluaran secara terpisah agar saldo tetap akurat.</p>
            <label className="field-label"><span>Nama barang</span><input className="text-input" maxLength={100} value={wishlistName} onChange={(event) => setWishlistName(event.target.value)} placeholder="Barang yang ingin dibeli" required /></label>
            <div className="form-row-2"><label className="field-label"><span>Estimasi harga (Rp)</span><input className="text-input" type="number" min="1" step="1000" value={wishlistPrice} onChange={(event) => setWishlistPrice(event.target.value)} required /></label><label className="field-label"><span>Jenis</span><select className="text-input" value={wishlistKind} onChange={(event) => setWishlistKind(event.target.value as 'need' | 'want')}><option value="need">Kebutuhan</option><option value="want">Keinginan · jeda 72 jam</option></select></label></div>
            <div className="form-row-2"><label className="field-label"><span>Prioritas</span><select className="text-input" value={wishlistPriority} onChange={(event) => setWishlistPriority(event.target.value as PriorityImportance)}><option value="high">Tinggi</option><option value="medium">Sedang</option><option value="low">Rendah</option></select></label><label className="field-label"><span>Target waktu (opsional)</span><input className="text-input" type="date" value={wishlistDate} onChange={(event) => setWishlistDate(event.target.value)} /></label></div>
            <label className="field-label"><span>Alasan pembelian</span><textarea className="text-input" rows={2} maxLength={400} value={wishlistReason} onChange={(event) => setWishlistReason(event.target.value)} placeholder="Apa fungsi atau alasan barang ini dibutuhkan?" /></label>
            <div className="planner-template-row"><button className="primary-button" type="submit">{editingWishlist ? 'Simpan perubahan' : 'Tambah wishlist'}</button>{editingWishlist && <button className="secondary-button" type="button" onClick={() => { setEditingWishlist(null); setWishlistName(''); setWishlistPrice(''); setWishlistReason('') }}>Batal edit</button>}</div>
          </form>
          {wishlistItems.length === 0 ? <div className="surface-card transaction-empty"><h3>Wishlist masih kosong</h3><p>Catat barang yang direncanakan beserta alasan dan estimasi harganya.</p></div> : <div className="item-list">{wishlistItems.map((item) => {
            const cooldown = getWishlistCooldown(item)
            const hoursLeft = Math.ceil(cooldown.remainingMs / 3_600_000)
            return <article className="surface-card habit-card" key={item.id}>
              <div className="habit-card-top"><div className="habit-card-title"><strong>{item.name}</strong><span>{item.kind === 'want' ? 'Keinginan' : 'Kebutuhan'} · prioritas {item.priority === 'high' ? 'tinggi' : item.priority === 'medium' ? 'sedang' : 'rendah'}</span></div><div className="priority-actions"><button className="ghost-icon-btn" title="Edit" onClick={() => editWish(item)} disabled={item.status === 'purchased'}><Icon name="edit" size={15} /></button><button className="ghost-icon-btn" title="Hapus" onClick={() => { if (window.confirm(`Hapus ${item.name} dari wishlist?`)) deleteWishlistItem(item.id) }}><Icon name="trash" size={15} /></button></div></div>
              <div className="habit-meta-row"><strong>{settings.hideBalance ? '••••' : formatRupiah(item.estimatedPrice)}</strong><span>{item.status === 'purchased' ? 'Sudah dibeli' : cooldown.eligible ? 'Siap diputuskan' : `Jeda 72 jam · sekitar ${hoursLeft} jam lagi`}</span></div>
              {item.reason && <p className="summary-caption">{item.reason}</p>}
              {item.targetDate && <p className="summary-caption">Target: {formatShortDate(item.targetDate)}</p>}
              {item.status === 'planned' && <button className="secondary-button full-width" onClick={() => confirmWishlistPurchase(item)}>{cooldown.eligible ? 'Tandai sudah dibeli' : 'Tetap tandai sudah dibeli (lewati jeda)'}</button>}
            </article>
          })}</div>}
        </section>
        {financeMessage && <div className="toast-banner">{financeMessage}</div>}
      </>}

      <Modal
        open={txModalOpen}
        title={editingTransaction ? 'Edit Transaksi' : txType === 'expense' ? 'Catat Pengeluaran' : 'Catat Pemasukan'}
        subtitle="Perubahan nominal dan tanggal akan menghitung ulang saldo"
        onClose={() => { setTxModalOpen(false); setEditingTransaction(null) }}
      >
        <form className="form-stack" onSubmit={handleAddTransaction}>
          <div className="segmented-control">
            <button
              type="button"
              className={txType === 'expense' ? 'active' : ''}
              onClick={() => {
                setTxType('expense')
                setTxCategory('Makan & Minum')
              }}
            >
              Pengeluaran
            </button>
            <button
              type="button"
              className={txType === 'income' ? 'active' : ''}
              onClick={() => {
                setTxType('income')
                setTxCategory('Gaji & Bonus')
              }}
            >
              Pemasukan
            </button>
          </div>

          <label className="field-label">
            <span>Nominal (Rp)</span>
            <input
              type="number"
              min={100}
              max={9007199254740991}
              step={100}
              className="text-input"
              placeholder="Contoh: 25000"
              value={txAmount}
              onChange={(e) => setTxAmount(e.target.value)}
              required
              autoFocus
            />
          </label>

          <label className="field-label">
            <span>Keterangan</span>
            <input
              type="text"
              className="text-input"
              placeholder="Contoh: Makan siang / Gaji bulanan"
              value={txTitle}
              maxLength={120}
              onChange={(e) => setTxTitle(e.target.value)}
              required
            />
          </label>

          <div className="form-row-2">
            <label className="field-label">
              <span>Kategori</span>
              <select
                className="text-input"
                value={txCategory}
                onChange={(e) => setTxCategory(e.target.value as TransactionCategory)}
              >
                {(txType === 'expense' ? EXPENSE_CATEGORIES : INCOME_CATEGORIES).map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
            </label>
            <label className="field-label">
              <span>Tanggal</span>
              <input
                type="date"
                className="text-input"
                value={txDate}
                onChange={(e) => setTxDate(e.target.value)}
                required
              />
            </label>
          </div>

          {txType === 'expense' && <label className="field-label"><span>Klasifikasi pengeluaran</span><select className="text-input" value={spendingKind} onChange={(event) => setSpendingKind(event.target.value as 'mandatory' | 'additional' | 'want' | 'unclassified')}><option value="mandatory">Kebutuhan wajib</option><option value="additional">Kebutuhan tambahan</option><option value="want">Keinginan</option><option value="unclassified">Belum diklasifikasi</option></select></label>}
          <button type="submit" className="primary-button full-width">
            <Icon name="check" size={16} /> {editingTransaction ? 'Simpan Perubahan' : 'Simpan Transaksi'}
          </button>
        </form>
      </Modal>

      <Modal
        open={backupModalOpen}
        title="Manajemen Data, Backup & Reset"
        subtitle="Cadangkan data atau mulai ulang dari nol (0)"
        onClose={() => setBackupModalOpen(false)}
      >
        <div className="form-stack">
          <p className="modal-desc">
            Semua data FokusTrack tersimpan secara privat di perangkatmu. Gunakan opsi di bawah untuk mencadangkan data atau mengulang streak dari 0.
          </p>
          <button type="button" className="primary-button full-width" onClick={handleDownloadBackup}>
            <Icon name="download" size={16} /> Unduh Backup JSON
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json"
            style={{ display: 'none' }}
            onChange={handleRestoreFile}
          />
          <button
            type="button"
            className="secondary-button full-width"
            onClick={() => fileInputRef.current?.click()}
          >
            <Icon name="upload" size={16} /> Pulihkan dari File JSON
          </button>
          <button
            type="button"
            className="secondary-button full-width"
            onClick={() => {
              loadSampleData()
              setBackupStatus('Contoh jadwal & transaksi berhasil ditambahkan.')
            }}
          >
            <Icon name="sparkles" size={16} /> Isi Contoh Data Awal
          </button>
          <div className="form-row-2">
            <button
              type="button"
              className="secondary-button full-width"
              onClick={() => {
                resetStreakOnly()
                setBackupStatus('Streak direset. Riwayat fokus dan status tugas tetap tersimpan.')
              }}
            >
              <Icon name="rotate-ccw" size={15} /> Reset Streak (0)
            </button>
            <button
              type="button"
              className="secondary-button danger-btn full-width"
              onClick={() => {
                const confirmed = window.confirm('Hapus seluruh jadwal, transaksi, riwayat fokus, dan pengaturan? Tindakan ini tidak dapat dibatalkan. Unduh backup terlebih dahulu bila diperlukan.')
                if (!confirmed) return
                resetAllData()
                setBackupStatus('Seluruh data berhasil direset.')
              }}
            >
              <Icon name="trash" size={15} /> Reset Semua Data
            </button>
          </div>
          {backupStatus && <div className="toast-banner">{backupStatus}</div>}
        </div>
      </Modal>
    </div>
  )
}
