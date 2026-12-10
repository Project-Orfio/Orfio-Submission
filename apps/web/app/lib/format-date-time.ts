const time = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const day = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo', weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
});
const preciseTime = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Africa/Cairo', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

export function formatTime(timestamp: string) {
  return time.format(new Date(timestamp));
}

export function formatDateTime(timestamp: string, includeSeconds = false) {
  const date = new Date(timestamp);
  return `${day.format(date)} at ${(includeSeconds ? preciseTime : time).format(date)}`;
}

export function formatSchedule(startsAt: string, endsAt: string) {
  const start = formatDateTime(startsAt);
  const end = day.format(new Date(startsAt)) === day.format(new Date(endsAt)) ? formatTime(endsAt) : formatDateTime(endsAt);
  return `${start} – ${end} Cairo time`;
}
