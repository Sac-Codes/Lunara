export function getLocalClock(
  timeZone: string,
  now: Date
): { localDate: string; minutesOfDay: number; timeZoneUsed: string } {
  let effectiveTz = timeZone || 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: effectiveTz }).format(now);
  } catch {
    effectiveTz = 'UTC';
  }

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: effectiveTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(now);

  const byType = new Map(parts.map((p) => [p.type, p.value]));
  const year = byType.get('year') ?? '1970';
  const month = byType.get('month') ?? '01';
  const day = byType.get('day') ?? '01';
  const hourRaw = Number(byType.get('hour') ?? '0');
  const hour = hourRaw === 24 ? 0 : hourRaw;
  const minute = Number(byType.get('minute') ?? '0');

  return {
    localDate: `${year}-${month}-${day}`,
    minutesOfDay: hour * 60 + minute,
    timeZoneUsed: effectiveTz,
  };
}

export function parseHhMmToMinutes(value: string, fallbackMinutes: number): number {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return fallbackMinutes;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function isWithinDeliveryWindow(
  currentMinutes: number,
  targetMinutes: number,
  windowMinutes: number
): boolean {
  return currentMinutes >= targetMinutes && currentMinutes < targetMinutes + windowMinutes;
}
