import { runProject } from './cerune.mjs';

export const LAST_MINUTE = localMinute('2099-12-31T23:59');

export function problem(publicCode) {
  return Object.assign(new Error(publicCode), { publicCode });
}

// The compiler sees three numbers. Bot credentials never enter the child environment.
export async function nextMinute(after, start, days) {
  try {
    const stdout = await runProject('next', [String(after), String(start), String(days)]);
    const value = stdout.trim();
    if (/^-?\d+$/.test(value)) {
      const minute = Number(value);
      if (minute === -1) return null;
      if (minute > after && minute >= start && minute <= LAST_MINUTE) return minute;
    }
  } catch {
    // Suppress child diagnostics, which can contain paths and local settings.
  }
  throw problem('scheduler-unavailable');
}

// Use a fixed-offset wall clock for the first release. UTC and JST have no DST transitions.
export function localMinute(text) {
  if (typeof text !== 'string' || !/^20\d\d-\d\d-\d\dT\d\d:\d\d$/.test(text)) {
    throw problem('invalid-date');
  }
  const ms = Date.parse(text + ':00Z');
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0,16) !== text) {
    throw problem('invalid-date');
  }
  return ms / 60000;
}
