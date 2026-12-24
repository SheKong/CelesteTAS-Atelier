// Times are kept and sent in UTC. A page shows them by the clock of the computer it is read on.

/** The day and the time of day, "2030-01-05" and "20:00:00". */
export const here = (at: string) => new Date(at).toLocaleString('sv-SE').split(' ') as [string, string]

/** The time zone of this computer: its name, and how far it is from UTC today. */
export function zone(now = new Date()) {
  const ahead = -now.getTimezoneOffset()
  const [hours, minutes] = [Math.floor(Math.abs(ahead) / 60), Math.abs(ahead) % 60]
  const utc = `UTC${ahead < 0 ? '−' : '+'}${hours}${minutes ? ':' + minutes : ''}`
  const parts = new Intl.DateTimeFormat('zh-CN', { timeZoneName: 'long' }).formatToParts(now)
  const name = parts.find((p) => p.type === 'timeZoneName')?.value ?? ''
  // Some places have no name in Chinese, only their distance from UTC once more.
  return !name || /^(GMT|UTC)/.test(name) ? utc : `${name}，${utc}`
}
