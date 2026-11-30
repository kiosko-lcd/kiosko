/**
 * Times in log lines, in the machine's local time zone, like the clock on the panels.
 * (`toISOString()` is UTC: a log saying 15:13 beside a panel showing 16:13 reads as wrong.)
 */
const two = (n: number) => String(n).padStart(2, '0');

/** `HH:MM:SS` in local time, the prefix of each console log line. */
export function logClock(at: number): string {
  const d = new Date(at);
  return `${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
}

/** `YYYY-MM-DD HH:MM:SS` in local time, for a moment named inside a log message (e.g. a job's next try). */
export function logStamp(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${logClock(at)}`;
}
