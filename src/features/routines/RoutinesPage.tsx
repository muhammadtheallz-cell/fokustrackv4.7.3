import { useState } from 'react'
import { useApp } from '../../context/AppContext'
import type { AppTab, HabitItem, PriorityImportance } from '../../types'
import { formatRupiah } from '../../utils/currency'
import { formatLongDate, formatShortDate, parseActivityDateTime, subtractMinutes } from '../../utils/date'
import { addDaysKey, calculateHabitStreak, getDueHabitProgress, getHabitStats, getMonthRange, getWeekRange } from '../../utils/discipline.js'
import Icon from '../../components/ui/Icon'

type Section = 'habits' | 'planner' | 'review' | 'diagnostics'
const DAY_LABELS = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab']
const SCHOOL_TEMPLATE = ['Selesaikan tugas sekolah paling penting', 'Belajar mandiri 30 menit', 'Siapkan perlengkapan untuk besok']
const WEEKEND_TEMPLATE = ['Review materi yang sudah dipelajari', 'Rapikan kamar dan area belajar', 'Rencanakan satu hal penting minggu depan']
const SPECIAL_TEMPLATE = ['Selesaikan agenda khusus yang paling penting', 'Sisihkan satu sesi fokus tanpa distraksi', 'Catat hal yang perlu disiapkan untuk besok']

function formatMinutes(value: number) {
  if (value < 60) return `${value} menit`
  const hours = Math.floor(value / 60)
  const minutes = value % 60
  return minutes ? `${hours} jam ${minutes} menit` : `${hours} jam`
}

export default function RoutinesPage({ onNavigate }: { onNavigate: (tab: AppTab) => void }) {
  const {
    todayKey, habits, habitLogs, dailyPriorities, activities, focusSessions, transactions,
    addHabit, updateHabit, archiveHabit, setHabitLog, addDailyPriority, toggleDailyPriority,
    deleteDailyPriority, startFocusForActivity, notificationPermission, requestNotifications,
    backgroundPushStatus, backgroundReminderSyncStatus, lastReminderSyncAt, triggerTestAlarm, remainingDailyBudget, budgetSettings, savingsContributions, settings,
  } = useApp()

  const [section, setSection] = useState<Section>('habits')
  const [habitFormOpen, setHabitFormOpen] = useState(false)
  const [editingHabit, setEditingHabit] = useState<HabitItem | null>(null)
  const [habitName, setHabitName] = useState('')
  const [habitDescription, setHabitDescription] = useState('')
  const [habitDays, setHabitDays] = useState<number[]>([1, 2, 3, 4, 5])
  const [habitReminderEnabled, setHabitReminderEnabled] = useState(false)
  const [habitReminderTime, setHabitReminderTime] = useState('19:00')
  const [habitError, setHabitError] = useState('')
  const [showArchived, setShowArchived] = useState(false)
  const [priorityTitle, setPriorityTitle] = useState('')
  const [priorityImportance, setPriorityImportance] = useState<PriorityImportance>('high')
  const [priorityMinutes, setPriorityMinutes] = useState('30')
  const [linkedActivityId, setLinkedActivityId] = useState('')
  const [priorityError, setPriorityError] = useState('')
  const [expandedHistory, setExpandedHistory] = useState<string | null>(null)

  const activeHabits = habits.filter((habit) => habit.active && !habit.archivedAt)
  const archivedHabits = habits.filter((habit) => !habit.active || Boolean(habit.archivedAt))
  const todayPriorities = dailyPriorities.filter((item) => item.date === todayKey)
    .sort((a, b) => Number(a.completed) - Number(b.completed) || a.createdAt.localeCompare(b.createdAt))
  const todayActivities = activities.filter((activity) => activity.date === todayKey)
  const dueProgress = getDueHabitProgress(activeHabits, habitLogs, todayKey)
  const completedPriorities = todayPriorities.filter((item) => item.completed).length
  const privateMoney = (amount: number) => settings.hideBalance ? '••••' : formatRupiah(amount)

  const week = getWeekRange(todayKey)
  const weekEnd = week.end < todayKey ? week.end : todayKey
  const weekActivities = activities.filter((item) => item.date >= week.start && item.date <= weekEnd)
  const weekCompletedActivities = weekActivities.filter((item) => item.completed).length
  const weekFocusSessions = focusSessions.filter((item) => item.date >= week.start && item.date <= weekEnd)
  const weekFocusMinutes = weekFocusSessions.reduce((sum, item) => sum + item.minutes, 0)
  const habitReview = activeHabits.reduce((sum, habit) => {
    const stats = getHabitStats(habit, habitLogs, week.start, weekEnd, todayKey)
    sum.scheduled += stats.scheduled
    sum.completed += stats.completed
    sum.rested += stats.rested
    sum.missed += stats.missed
    return sum
  }, { scheduled: 0, completed: 0, rested: 0, missed: 0 })
  const habitReviewPercent = habitReview.scheduled > 0 ? Math.round(habitReview.completed / habitReview.scheduled * 100) : 0
  const habitPerformance = activeHabits.map((habit) => ({
    habit,
    stats: getHabitStats(habit, habitLogs, week.start, weekEnd, todayKey),
  })).filter((entry) => entry.stats.scheduled > 0)
  const mostConsistentHabit = habitPerformance.filter((entry) => entry.stats.completed > 0).sort((a, b) => b.stats.percentage - a.stats.percentage || b.stats.completed - a.stats.completed)[0]
  const habitNeedingAttention = [...habitPerformance].filter((entry) => entry.stats.missed > 0).sort((a, b) => a.stats.percentage - b.stats.percentage || b.stats.missed - a.stats.missed)[0]
  const weekTransactions = transactions.filter((item) => item.date >= week.start && item.date <= weekEnd)
  const weekIncome = weekTransactions.filter((item) => item.type === 'income').reduce((sum, item) => sum + item.amount, 0)
  const weekExpense = weekTransactions.filter((item) => item.type === 'expense').reduce((sum, item) => sum + item.amount, 0)
  const weekExpenseByCategory = weekTransactions.filter((item) => item.type === 'expense').reduce<Record<string, number>>((sum, item) => {
    sum[item.category] = (sum[item.category] || 0) + item.amount
    return sum
  }, {})
  const weekSavingsAllocated = savingsContributions.filter((entry) => entry.date >= week.start && entry.date <= weekEnd).reduce((sum, entry) => sum + entry.amount, 0)
  const monthPrefix = todayKey.slice(0, 7)
  const monthExpenseForReview = transactions.filter((item) => item.type === 'expense' && item.date.startsWith(monthPrefix)).reduce((sum, item) => sum + item.amount, 0)
  const weeklyBudgetRemaining = budgetSettings.weeklyLimit > 0 ? budgetSettings.weeklyLimit - weekExpense : null
  const monthlyBudgetRemaining = budgetSettings.monthlyLimit > 0 ? budgetSettings.monthlyLimit - monthExpenseForReview : null
  const weeklyRecommendations: string[] = []
  if (weekActivities.length > weekCompletedActivities) weeklyRecommendations.push(`Pilih ulang ${weekActivities.length - weekCompletedActivities} aktivitas tertunda dan pindahkan yang tidak mendesak.`)
  if (habitReview.missed > 0) weeklyRecommendations.push('Kurangi target kebiasaan yang sering terlewat atau buat jadwalnya lebih realistis.')
  if (weeklyBudgetRemaining !== null && weeklyBudgetRemaining < 0) weeklyRecommendations.push('Tinjau kategori pengeluaran minggu ini karena totalnya melewati batas anggaran mingguan.')
  if (monthlyBudgetRemaining !== null && monthlyBudgetRemaining < 0) weeklyRecommendations.push('Evaluasi anggaran bulanan dan rencana pengeluaran karena total bulan ini sudah melewati batas.')
  if (weeklyRecommendations.length === 0 && (weekActivities.length || habitReview.scheduled || weekTransactions.length)) weeklyRecommendations.push('Pertahankan pola yang berjalan dan pilih maksimal tiga prioritas penting untuk minggu berikutnya.')
  const currentTime = Date.now()
  const missedReminderCount = activities.filter((activity) => {
    if (activity.completed || !activity.reminderEnabled || activity.date < addDaysKey(todayKey, -7) || activity.date > todayKey) return false
    const triggerAt = activity.snoozedUntil ? new Date(activity.snoozedUntil) : subtractMinutes(parseActivityDateTime(activity.date, activity.startTime), activity.reminderMinutesBefore)
    return Number.isFinite(triggerAt.getTime()) && currentTime - triggerAt.getTime() > 10 * 60_000
  }).length

  function resetHabitForm() {
    setEditingHabit(null)
    setHabitName('')
    setHabitDescription('')
    setHabitDays([1, 2, 3, 4, 5])
    setHabitReminderEnabled(false)
    setHabitReminderTime('19:00')
    setHabitError('')
  }

  function editHabit(habit: HabitItem) {
    setEditingHabit(habit)
    setHabitName(habit.name)
    setHabitDescription(habit.description)
    setHabitDays([...habit.daysOfWeek])
    setHabitReminderEnabled(habit.reminderEnabled)
    setHabitReminderTime(habit.reminderTime)
    setHabitError('')
    setHabitFormOpen(true)
  }

  async function saveHabit(event: React.FormEvent) {
    event.preventDefault()
    if (!habitName.trim()) return setHabitError('Nama kebiasaan wajib diisi.')
    if (!habitDays.length) return setHabitError('Pilih minimal satu hari aktif. Hari lain dianggap istirahat.')
    if (habitReminderEnabled && notificationPermission !== 'granted') await requestNotifications()
    const payload = {
      name: habitName.trim(), description: habitDescription.trim(), daysOfWeek: habitDays,
      reminderEnabled: habitReminderEnabled, reminderTime: habitReminderTime,
    }
    if (editingHabit) updateHabit(editingHabit.id, payload)
    else addHabit(payload)
    setHabitFormOpen(false)
    resetHabitForm()
  }

  function applyTemplate(items: string[]) {
    if (todayPriorities.length > 0) {
      setPriorityError('Template hanya dapat diterapkan saat prioritas hari ini masih kosong.')
      return
    }
    for (const title of items) addDailyPriority({ date: todayKey, title, importance: 'medium', estimatedMinutes: 30 })
    setPriorityError('Template berhasil diterapkan.')
  }

  function savePriority(event: React.FormEvent) {
    event.preventDefault()
    const duration = Number(priorityMinutes)
    if (!priorityTitle.trim() || !Number.isInteger(duration) || duration < 5 || duration > 720) {
      setPriorityError('Isi nama tugas dan estimasi 5–720 menit.')
      return
    }
    const activity = activities.find((item) => item.id === linkedActivityId)
    const added = addDailyPriority({
      date: todayKey, title: priorityTitle.trim(), importance: priorityImportance,
      estimatedMinutes: duration, linkedActivityId: activity?.id,
    })
    setPriorityError(added ? '' : 'Maksimal tiga prioritas per hari. Hapus satu sebelum menambah lagi.')
    if (added) {
      setPriorityTitle('')
      setPriorityMinutes('30')
      setPriorityImportance('high')
      setLinkedActivityId('')
    }
  }

  function applyLog(habit: HabitItem, status: 'done' | 'rest') {
    const existing = habitLogs.find((log) => log.habitId === habit.id && log.date === todayKey)
    setHabitLog(habit.id, todayKey, existing?.status === status ? null : status)
  }

  const sectionButtons: { id: Section; label: string }[] = [
    { id: 'habits', label: 'Kebiasaan' }, { id: 'planner', label: 'Prioritas' },
    { id: 'review', label: 'Review' }, { id: 'diagnostics', label: 'Pengingat' },
  ]

  return (
    <div className="page-stack">
      <section className="page-heading">
        <div><p className="eyebrow">DAILY DISCIPLINE</p><h1>Rutin <span className="gradient-text">&amp; rencana.</span></h1><p className="heading-subtitle">Bangun konsistensi melalui langkah kecil yang bisa dijalankan.</p></div>
        <span className="day-chip"><span className="day-chip-dot" />{formatLongDate()}</span>
      </section>
      <div className="routine-tabs" role="tablist" aria-label="Bagian rutinitas">
        {sectionButtons.map((item) => <button type="button" key={item.id} role="tab" aria-selected={section === item.id} className={`routine-tab ${section === item.id ? 'active' : ''}`} onClick={() => setSection(item.id)}>{item.label}</button>)}
      </div>

      {section === 'habits' && <>
        <section className="surface-card routine-progress-card">
          <div className="routine-progress-top"><div><p className="eyebrow">PROGRES HARI INI</p><h2>{dueProgress.completed} selesai · {dueProgress.rested} istirahat</h2></div><strong>{dueProgress.percentage}%</strong></div>
          <div className="progress-track"><span style={{ width: `${dueProgress.percentage}%` }} /></div>
          <p className="summary-caption">Progres menghitung kebiasaan yang sudah ditandai selesai atau istirahat. Hari di luar jadwal tidak dihitung gagal.</p>
        </section>
        <section className="section-block">
          <div className="section-heading"><div><p className="eyebrow">HABIT TRACKER</p><h2>Kebiasaan hari ini</h2></div><button className="primary-button compact-button" onClick={() => { resetHabitForm(); setHabitFormOpen((value) => !value) }}><Icon name="plus" size={15} /> Tambah</button></div>
          {habitFormOpen && <form className="surface-card form-stack routine-form" onSubmit={saveHabit}>
            <div className="routine-form-heading"><strong>{editingHabit ? 'Edit kebiasaan' : 'Kebiasaan baru'}</strong><button type="button" className="ghost-icon-btn" onClick={() => { setHabitFormOpen(false); resetHabitForm() }} aria-label="Tutup"><Icon name="x" size={16} /></button></div>
            <label className="field-label"><span>Nama kebiasaan</span><input className="text-input" maxLength={80} value={habitName} onChange={(event) => setHabitName(event.target.value)} placeholder="Contoh: Belajar bahasa Inggris" required /></label>
            <label className="field-label"><span>Deskripsi (opsional)</span><textarea className="text-input" rows={2} maxLength={400} value={habitDescription} onChange={(event) => setHabitDescription(event.target.value)} placeholder="Apa yang ingin kamu lakukan?" /></label>
            <div className="field-label"><span>Hari aktif (hari lain dianggap istirahat)</span><div className="weekday-picker">{DAY_LABELS.map((day, index) => <button type="button" key={day} aria-pressed={habitDays.includes(index)} className={habitDays.includes(index) ? 'selected' : ''} onClick={() => setHabitDays((old) => old.includes(index) ? old.filter((value) => value !== index) : [...old, index].sort())}>{day}</button>)}</div></div>
            <label className="routine-toggle"><input type="checkbox" checked={habitReminderEnabled} onChange={(event) => setHabitReminderEnabled(event.target.checked)} /><span>Pengingat saat aplikasi berjalan</span></label>
            {habitReminderEnabled && <label className="field-label"><span>Waktu pengingat</span><input type="time" className="text-input" value={habitReminderTime} onChange={(event) => setHabitReminderTime(event.target.value)} /></label>}
            {habitError && <p className="form-error">{habitError}</p>}
            <button className="primary-button full-width" type="submit"><Icon name="check" size={15} /> Simpan kebiasaan</button>
          </form>}
          {activeHabits.length === 0 ? <div className="surface-card transaction-empty"><span className="transaction-empty-icon"><Icon name="target" size={22} /></span><h3>Mulai dari satu kebiasaan</h3><p>Pilih kebiasaan sederhana dan jadwalkan hari yang realistis. Kamu bisa mengubah jadwal kapan saja.</p><button className="primary-button" onClick={() => { resetHabitForm(); setHabitFormOpen(true) }}><Icon name="plus" size={15} /> Buat kebiasaan pertama</button></div> : <div className="item-list">
            {activeHabits.map((habit) => {
              const todayLog = habitLogs.find((log) => log.habitId === habit.id && log.date === todayKey)
              const [year, month, day] = todayKey.split('-').map(Number)
              const dueToday = habit.daysOfWeek.includes(new Date(year, month - 1, day).getDay())
              const streak = calculateHabitStreak(habit, habitLogs, todayKey)
              const stats = getHabitStats(habit, habitLogs, addDaysKey(todayKey, -6), todayKey, todayKey)
              const monthStats = getHabitStats(habit, habitLogs, getMonthRange(todayKey).start, todayKey, todayKey)
              const recentLogs = habitLogs.filter((log) => log.habitId === habit.id).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 14)
              return <article key={habit.id} className="surface-card habit-card">
                <div className="habit-card-top"><div className="habit-card-title"><strong>{habit.name}</strong><span>{habit.description || `${habit.daysOfWeek.length} hari terjadwal per minggu`}</span></div><div className="habit-card-actions"><button className="ghost-icon-btn" title="Edit" aria-label="Edit kebiasaan" onClick={() => editHabit(habit)}><Icon name="edit" size={15} /></button><button className="ghost-icon-btn" title="Arsipkan" aria-label="Arsipkan kebiasaan" onClick={() => archiveHabit(habit.id)}><Icon name="archive" size={15} /></button></div></div>
                <div className="habit-meta-row"><span className="habit-streak"><Icon name="zap" size={13} /> {streak} streak</span><span>{stats.percentage}% · 7 hari</span><span>{monthStats.percentage}% · bulan ini</span><button className="text-button" onClick={() => setExpandedHistory((old) => old === habit.id ? null : habit.id)}>{expandedHistory === habit.id ? 'Tutup riwayat' : 'Riwayat'}</button></div>
                <div className="progress-track slim" title="Konsistensi 7 hari"><span style={{ width: `${stats.percentage}%` }} /></div><div className="progress-track slim" title="Konsistensi bulan ini"><span className="month-progress" style={{ width: `${monthStats.percentage}%` }} /></div>
                {dueToday ? <div className="habit-action-row"><button type="button" className={`habit-action ${todayLog?.status === 'done' ? 'active' : ''}`} onClick={() => applyLog(habit, 'done')}><Icon name="check" size={15} /> {todayLog?.status === 'done' ? 'Selesai' : 'Tandai selesai'}</button><button type="button" className={`habit-action rest ${todayLog?.status === 'rest' ? 'active' : ''}`} onClick={() => applyLog(habit, 'rest')}>Hari istirahat</button></div> : <p className="habit-rest-note">Hari ini bukan jadwal kebiasaan ini.</p>}
                {expandedHistory === habit.id && <div className="habit-history"><strong>Riwayat terbaru</strong>{recentLogs.length ? recentLogs.map((log) => <div className="history-line" key={log.id}><span>{formatShortDate(log.date)}</span><span className={log.status === 'done' ? 'text-mint' : 'text-soft'}>{log.status === 'done' ? 'Selesai' : 'Istirahat'}</span></div>) : <p className="summary-caption">Belum ada riwayat.</p>}</div>}
              </article>
            })}
          </div>}
        </section>
        {archivedHabits.length > 0 && <section className="section-block"><button className="text-button" onClick={() => setShowArchived((value) => !value)}>{showArchived ? 'Sembunyikan' : 'Tampilkan'} kebiasaan arsip ({archivedHabits.length})</button>{showArchived && <div className="item-list">{archivedHabits.map((habit) => <div key={habit.id} className="surface-card task-row"><div className="task-info"><strong>{habit.name}</strong><span className="task-meta">Diarsipkan · riwayat tetap disimpan</span></div><button className="secondary-button" onClick={() => updateHabit(habit.id, { active: true, archivedAt: undefined })}>Pulihkan</button></div>)}</div>}</section>}
      </>}

      {section === 'planner' && <>
        <section className="surface-card routine-progress-card"><div className="routine-progress-top"><div><p className="eyebrow">DAILY PLANNER</p><h2>Prioritas utama hari ini</h2></div><strong>{completedPriorities}/{todayPriorities.length}</strong></div><p className="summary-caption">Pilih maksimal tiga hal yang paling penting. Sisanya boleh menunggu.</p><div className="planner-template-row"><button className="secondary-button" onClick={() => applyTemplate(SCHOOL_TEMPLATE)}>Template hari sekolah</button><button className="secondary-button" onClick={() => applyTemplate(WEEKEND_TEMPLATE)}>Template akhir pekan</button><button className="secondary-button" onClick={() => applyTemplate(SPECIAL_TEMPLATE)}>Template jadwal khusus</button></div></section>
        <section className="section-block"><div className="section-heading"><div><p className="eyebrow">TOP 3</p><h2>Fokus yang perlu dijaga</h2></div><span className="muted-pill">{todayPriorities.length}/3</span></div>
          <form className="surface-card form-stack routine-form" onSubmit={savePriority}>
            <label className="field-label"><span>Prioritas baru</span><input className="text-input" maxLength={120} value={priorityTitle} onChange={(event) => setPriorityTitle(event.target.value)} placeholder="Apa satu hal penting hari ini?" /></label>
            <div className="form-row-2"><label className="field-label"><span>Kepentingan</span><select className="text-input" value={priorityImportance} onChange={(event) => setPriorityImportance(event.target.value as PriorityImportance)}><option value="high">Tinggi</option><option value="medium">Sedang</option><option value="low">Rendah</option></select></label><label className="field-label"><span>Estimasi menit</span><input className="text-input" type="number" min={5} max={720} step={5} value={priorityMinutes} onChange={(event) => setPriorityMinutes(event.target.value)} /></label></div>
            {todayActivities.length > 0 && <label className="field-label"><span>Hubungkan ke kalender (opsional)</span><select className="text-input" value={linkedActivityId} onChange={(event) => setLinkedActivityId(event.target.value)}><option value="">Tidak dihubungkan</option>{todayActivities.map((activity) => <option value={activity.id} key={activity.id}>{activity.startTime} · {activity.title}</option>)}</select></label>}
            {priorityError && <p className="form-error">{priorityError}</p>}<button type="submit" className="primary-button full-width" disabled={todayPriorities.length >= 3}><Icon name="plus" size={15} /> Tambah prioritas</button>
          </form>
          {todayPriorities.length === 0 ? <div className="surface-card transaction-empty"><h3>Belum ada prioritas</h3><p>Gunakan template atau tambahkan satu tugas paling penting.</p></div> : <div className="item-list">{todayPriorities.map((priority) => {
            const linked = activities.find((activity) => activity.id === priority.linkedActivityId)
            return <article className={`surface-card priority-row ${priority.completed ? 'is-complete' : ''}`} key={priority.id}><button className={`priority-check ${priority.completed ? 'checked' : ''}`} aria-label={priority.completed ? 'Batalkan selesai' : 'Tandai selesai'} onClick={() => toggleDailyPriority(priority.id)}><Icon name="check" size={15} /></button><div className="priority-body"><strong>{priority.title}</strong><div className="task-meta"><span className={`importance-tag ${priority.importance}`}>{priority.importance === 'high' ? 'Penting' : priority.importance === 'medium' ? 'Sedang' : 'Rendah'}</span><span>{formatMinutes(priority.estimatedMinutes)}</span>{linked && <span>Kalender: {linked.startTime}</span>}</div></div><div className="priority-actions"><button className="ghost-icon-btn" title="Mulai sesi fokus" aria-label="Mulai fokus" onClick={() => startFocusForActivity(priority.title, onNavigate)}><Icon name="play" size={15} /></button><button className="ghost-icon-btn" title="Hapus" aria-label="Hapus prioritas" onClick={() => deleteDailyPriority(priority.id)}><Icon name="trash" size={15} /></button></div></article>
          })}</div>}
        </section>
      </>}

      {section === 'review' && <>
        <section className="surface-card routine-progress-card"><p className="eyebrow">WEEKLY REVIEW · {formatShortDate(week.start)} — {formatShortDate(weekEnd)}</p><h2>Ringkasan minggu berjalan</h2><p className="summary-caption">Semua angka dihitung dari catatan yang tersimpan. Minggu ini masih berjalan, jadi periode berakhir pada hari ini.</p></section>
        <section className="summary-grid finance-summary-grid">
          <article className="surface-card summary-card"><span className="card-kicker">AKTIVITAS SELESAI</span><div className="summary-value compact">{weekCompletedActivities}/{weekActivities.length}</div><p className="summary-caption">Selesai / total</p></article>
          <article className="surface-card summary-card"><span className="card-kicker">WAKTU FOKUS</span><div className="summary-value compact">{formatMinutes(weekFocusMinutes)}</div><p className="summary-caption">{weekFocusSessions.length} sesi</p></article>
          <article className="surface-card summary-card"><span className="card-kicker">HABIT CONSISTENCY</span><div className="summary-value compact">{habitReviewPercent}%</div><p className="summary-caption">{habitReview.completed} selesai · {habitReview.rested} istirahat</p></article>
          <article className="surface-card summary-card"><span className="card-kicker">PENGELUARAN</span><div className="summary-value compact">{settings.hideBalance ? '••••' : formatRupiah(weekExpense, true)}</div><p className="summary-caption">Pemasukan {settings.hideBalance ? '••••' : formatRupiah(weekIncome, true)}</p></article>
        </section>
        <section className="section-block"><div className="section-heading"><div><p className="eyebrow">PRODUCTIVITY</p><h2>Aktivitas &amp; kebiasaan</h2></div></div><div className="surface-card review-list"><div className="review-line"><span>Aktivitas tertunda</span><strong>{weekActivities.length - weekCompletedActivities}</strong></div><div className="review-line"><span>Hari kebiasaan terlewat</span><strong>{habitReview.missed}</strong></div><div className="review-line"><span>Hari istirahat tercatat</span><strong>{habitReview.rested}</strong></div><div className="review-line"><span>Kebiasaan paling konsisten</span><strong>{mostConsistentHabit ? `${mostConsistentHabit.habit.name} · ${mostConsistentHabit.stats.percentage}%` : 'Belum cukup data'}</strong></div><div className="review-line"><span>Perlu diperhatikan</span><strong>{habitNeedingAttention ? `${habitNeedingAttention.habit.name} · ${habitNeedingAttention.stats.missed} terlewat` : 'Tidak ada yang tercatat terlewat'}</strong></div><div className="review-line"><span>Prioritas harian selesai</span><strong>{dailyPriorities.filter((item) => item.date >= week.start && item.date <= weekEnd && item.completed).length}</strong></div></div></section>
        <section className="section-block"><div className="section-heading"><div><p className="eyebrow">FINANCE</p><h2>Arus keuangan</h2></div></div><div className="surface-card review-list"><div className="review-line"><span>Total pemasukan</span><strong className="text-mint">{privateMoney(weekIncome)}</strong></div><div className="review-line"><span>Total pengeluaran</span><strong className="text-coral">{privateMoney(weekExpense)}</strong></div><div className="review-line"><span>Arus bersih minggu ini</span><strong>{privateMoney(weekIncome - weekExpense)}</strong></div>{Object.entries(weekExpenseByCategory).sort((a, b) => b[1] - a[1]).map(([category, amount]) => <div className="review-line" key={category}><span>{category}</span><strong>{privateMoney(amount)}</strong></div>)}<div className="review-line"><span>Alokasi tabungan minggu ini</span><strong>{privateMoney(weekSavingsAllocated)}</strong></div><div className="review-line"><span>Sisa anggaran harian hari ini</span><strong>{privateMoney(remainingDailyBudget)}</strong></div><div className="review-line"><span>Sisa anggaran mingguan</span><strong>{weeklyBudgetRemaining === null ? 'Tidak diatur' : privateMoney(weeklyBudgetRemaining)}</strong></div><div className="review-line"><span>Sisa anggaran bulanan</span><strong>{monthlyBudgetRemaining === null ? 'Tidak diatur' : privateMoney(monthlyBudgetRemaining)}</strong></div></div></section>
        <section className="section-block"><div className="section-heading"><div><p className="eyebrow">NEXT WEEK</p><h2>Hal yang bisa diperbaiki</h2></div></div><div className="surface-card review-list">{weeklyRecommendations.length ? weeklyRecommendations.map((recommendation) => <div className="review-line" key={recommendation}><span>{recommendation}</span></div>) : <p className="summary-caption">Belum cukup catatan untuk membuat rekomendasi berbasis data. Mulai catat aktivitas, fokus, kebiasaan, atau transaksi minggu ini.</p>}</div></section>
      </>}

      {section === 'diagnostics' && <>
        <section className="surface-card routine-progress-card"><p className="eyebrow">REMINDER RELIABILITY</p><h2>Status pengingat perangkat</h2><p className="summary-caption">Mode GitHub + Vercel memakai pengingat lokal saat aplikasi berjalan. Push saat PWA ditutup memerlukan backend dan penjadwal yang aktif; ini tidak diaktifkan secara default.</p></section>
        <section className="surface-card review-list">
          <div className="review-line"><span>Izin notifikasi browser</span><strong>{notificationPermission === 'granted' ? 'Diizinkan' : notificationPermission === 'denied' ? 'Ditolak' : notificationPermission === 'unsupported' ? 'Tidak didukung' : 'Belum diminta'}</strong></div>
          <div className="review-line"><span>Status Push subscription / server</span><strong>{backgroundPushStatus === 'ready' ? 'Terdaftar · siap' : backgroundPushStatus === 'not-configured' ? 'Server belum dikonfigurasi' : backgroundPushStatus === 'not-enabled' ? 'Perangkat belum terdaftar' : backgroundPushStatus === 'unsupported' ? 'Tidak didukung perangkat' : backgroundPushStatus === 'permission-required' ? 'Izin diperlukan' : 'Terjadi kesalahan koneksi'}</strong></div>
          <div className="review-line"><span>Sinkronisasi jadwal Push</span><strong>{backgroundReminderSyncStatus === 'synced' ? 'Berhasil' : backgroundReminderSyncStatus === 'syncing' ? 'Sedang disinkronkan' : backgroundReminderSyncStatus === 'error' ? 'Gagal' : 'Belum aktif'}</strong></div>
          <div className="review-line"><span>Sinkronisasi terakhir</span><strong>{lastReminderSyncAt ? new Date(lastReminderSyncAt).toLocaleString('id-ID') : 'Belum ada'}</strong></div>
          <div className="review-line"><span>Jadwal kegiatan aktif</span><strong>{activities.filter((item) => item.reminderEnabled && !item.completed).length}</strong></div>
          <div className="review-line"><span>Pengingat melewati jendela lokal 10 menit</span><strong>{missedReminderCount}</strong></div>
          <div className="review-line"><span>Pengingat kebiasaan lokal</span><strong>{habits.filter((item) => item.active && item.reminderEnabled).length} aktif</strong></div>
          <div className="review-line"><span>Pengingat kebiasaan</span><strong>Saat aplikasi berjalan</strong></div>
          <div className="diagnostic-actions"><button className="secondary-button" onClick={() => void requestNotifications()}>Periksa / minta izin</button><button className="primary-button" onClick={triggerTestAlarm}><Icon name="bell-ring" size={15} /> Tes alarm &amp; notifikasi lokal</button></div>
        </section>
        <p className="summary-caption">Hitungan terlewat berarti pengingat kegiatan belum selesai dan waktu pemicunya lewat lebih dari 10 menit; ini bukan bukti Push gagal terkirim. Dalam deployment GitHub + Vercel standar, status Push akan tetap belum dikonfigurasi. Pengingat lokal hanya berjalan saat aplikasi aktif; browser Android dan optimasi baterai tetap dapat memengaruhi ketepatan notifikasi.</p>
      </>}
    </div>
  )
}
