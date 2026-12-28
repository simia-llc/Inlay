const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const key = /^[A-Za-z][A-Za-z0-9_-]*$/;
export function validateSchedules(value = [], dependencies = []) {
  if (!Array.isArray(value)) throw Error('Schedule declarations must be an array');
  const ids = new Set();
  for (const schedule of value) {
    if (!object(schedule) || !key.test(schedule.id ?? '') || ids.has(schedule.id.toLowerCase())
      || !key.test(schedule.agentId ?? ''))
      throw Error('Invalid or duplicate schedule identity');
    ids.add(schedule.id.toLowerCase());
    if (!dependencies.some(d => d.kind === 'function' && d.contract === schedule.contract)) throw Error('Schedule requires a declared Function dependency');
    if (typeof schedule.enabled !== 'boolean') throw Error('Schedule enabled state must be explicit');
    if (typeof schedule.startsAt !== 'string'
      || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(schedule.startsAt)
      || !Number.isFinite(Date.parse(schedule.startsAt))
      || new Date(schedule.startsAt).toISOString() !== schedule.startsAt.replace(/Z$/,schedule.startsAt.includes('.')?'Z':'.000Z'))
      throw Error('Schedule start must be an exact UTC timestamp');
    const parameters = schedule.parameters ?? {};
    if (!object(parameters) || Object.keys(parameters).some(k => !key.test(k))) throw Error('Invalid scheduled Function parameters');
    const frequency = schedule.frequency;
    if (!object(frequency) || !['interval','daily','weekly','once'].includes(frequency.kind)) throw Error('Invalid schedule frequency');
    if (frequency.kind === 'interval'
      && (!Number.isInteger(frequency.minutes) || frequency.minutes < 1 || frequency.minutes > 2147483647))
      throw Error('Schedule interval must be a positive native Int32 minute count');
    if (frequency.kind === 'interval'
      && Math.floor(frequency.minutes / 60) * 10000 + (frequency.minutes % 60) * 100 > 2147483647)
      throw Error('Schedule interval exceeds the native Int32 hhhmmss field representation');
    if (['daily','weekly'].includes(frequency.kind)
      && (typeof frequency.timeZone !== 'string'
        || !frequency.timeZone.trim()
        || !/^([01]\d|2[0-3]):[0-5]\d$/.test(frequency.time ?? '')))
      throw Error('Daily/weekly schedules require an explicit local time and time zone');
    if (frequency.kind === 'weekly'
      && (!Array.isArray(frequency.days)
        || !frequency.days.length
        || frequency.days.length > 7
        || new Set(frequency.days).size !== frequency.days.length
        || frequency.days.some(d => !Number.isInteger(d) || d < 0 || d > 6)))
      throw Error('Weekly schedule requires unique weekday numbers 0 through 6');
  }
  return structuredClone(value);
}
