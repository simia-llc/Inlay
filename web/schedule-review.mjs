const weekdays = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
export function scheduleReviewRows(schedule, dependencies = [], previous = false) {
  const dependency = dependencies.find(d => d.contract === schedule.contract);
  const frequency = schedule.frequency;
  const cadence = frequency.kind === 'interval' ? `Every ${frequency.minutes} minute${frequency.minutes === 1 ? '' : 's'}`
    : frequency.kind === 'once' ? 'Once'
    : frequency.kind === 'daily' ? `Daily at ${frequency.time} (${frequency.timeZone})`
    : `${frequency.days.map(day => weekdays[day]).join(', ')} at ${frequency.time} (${frequency.timeZone})`;
  return [
    ['Schedule', schedule.id],
    ['Task agent', schedule.agentId],
    ['Declared Function', dependency ? `${dependency.library}.${dependency.function}` : schedule.contract],
    ['Contract', schedule.contract],
    ['First run (UTC)', schedule.startsAt],
    ['Repeats', cadence],
    ['After activation', previous ? 'Switched off with the previous version' : schedule.enabled ? 'Enabled' : 'Disabled'],
    ...Object.entries(schedule.parameters ?? {}).map(([name, value]) => [`Parameter: ${name}`, typeof value === 'string' ? value : JSON.stringify(value)]),
  ];
}
