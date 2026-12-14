export const timeZone = 'Asia/Shanghai'
const shanghai = new Intl.DateTimeFormat('sv-SE', { timeZone })
export const today = (now = new Date()) => shanghai.format(now)

export function validDate(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value
}

export function addDays(date, amount) {
  const time = new Date(date + 'T00:00:00Z')
  time.setUTCDate(time.getUTCDate() + amount)
  return time.toISOString().slice(0, 10)
}

export function daysBetween(start, end) {
  return (Date.parse(end) - Date.parse(start)) / 86_400_000
}

export function nextAnniversary(original, current) {
  const startYear = Number(original.slice(0, 4))
  let year = Math.max(startYear + 1, Number(current.slice(0, 4)))
  const inYear = (value) => {
    const date = value + original.slice(4)
    return validDate(date) ? date : value + '-02-28'
  }
  if (inYear(year) < current) year++
  const date = inYear(year)
  return { date, number: year - startYear, days: daysBetween(current, date) }
}
