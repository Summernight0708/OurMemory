const shanghai = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit',
})
export function today(now = new Date()) {
  const parts = Object.fromEntries(shanghai.formatToParts(now).map(({ type, value }) => [type, value]))
  return `${parts.year}-${parts.month}-${parts.day}`
}
export function addDays(date: string, amount: number) {
  const time = new Date(date + 'T00:00:00Z')
  time.setUTCDate(time.getUTCDate() + amount)
  return time.toISOString().slice(0, 10)
}
export function daysBetween(from: string, to: string) {
  return (Date.parse(to) - Date.parse(from)) / 86_400_000
}

export function relationshipDays(startDate: string | null | undefined, date = today()) {
  if (!startDate) return null
  const elapsed = daysBetween(startDate, date)
  return Number.isFinite(elapsed) ? Math.max(0, elapsed + 1) : null
}
