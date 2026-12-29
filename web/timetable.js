export const clockFormat = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const weekdayFormat = new Intl.DateTimeFormat('en-US', { timeZone: 'Asia/Shanghai', weekday: 'short' });
export function cityTime(date = new Date()) {
  const [h, m, s] = clockFormat.format(date).split(':').map(Number);
  const overnight = h < 4;
  const weekday = weekdayFormat.format(new Date(date.getTime() - (overnight ? 86400000 : 0)));
  return { minute: h * 60 + m + s / 60 + (overnight ? 1440 : 0), weekday: !['Sat', 'Sun'].includes(weekday) };
}
export function hhmm(minute) {
  if (minute == null) return '—';
  const rounded = Math.floor(minute + 1e-6);
  return (rounded >= 1440 ? '次日 ' : '') +
    String(Math.floor(rounded / 60) % 24).padStart(2, '0') + ':' + String(rounded % 60).padStart(2, '0');
}

function headway(line, minute, weekday) {
  if (minute < 390 || minute >= 1380) return null;
  if (minute >= 1320) return 10;
  const evening = minute >= 1020 && minute < 1140;
  const morning = weekday && minute >= 420 && minute < 540;
  if (line.name === '1号线' || line.name === '2号线') {
    const superPeak = weekday && ((minute >= 450 && minute < 510) || (minute >= 1065 && minute < 1125));
    return superPeak ? 4.5 : morning || evening ? 5 : 6 + 50 / 60;
  }
  if (line.name === '4号线') return morning || evening ? 5.5 : 6 + 50 / 60;
  if (line.name === '5号线') return morning || (weekday && evening) ? 6 + 50 / 60 : 7 + 50 / 60;
  if (line.name === '6号线') return morning || (weekday && evening) ? 7 + 50 / 60 : 9 + 20 / 60;
  return null;
}

function train(line, direction, calls, kind, estimated) {
  if (calls.length < 2 || calls.some((c, i) => !Number.isFinite(c.minute) || (i && c.minute <= calls[i - 1].minute))) return null;
  return {
    id: [line.id, direction, kind, calls[0].minute.toFixed(3)].join('/'),
    line: line.id, direction, calls, kind, estimated, terminal: calls.at(-1).station,
  };
}

function special(line, direction, path, pattern, kind) {
  const calls = path.flatMap(stop => {
    const text = stop.calls[direction].notes.join(' | ');
    const time = text.match(pattern);
    return time ? [{ station: stop.station, minute: Number(time[1]) * 60 + Number(time[2]) }] : [];
  });
  return train(line, direction, calls, kind, false);
}

export function buildTrips(network, weekday) {
  const trips = [];
  for (const line of network.lines) {
    for (const direction of [0, 1]) {
      const path = direction ? line.stops.slice().reverse() : line.stops;
      const official = key => path.map(stop => ({ station: stop.station, minute: stop.calls[direction][key] }));
      const first = train(line, direction, official('first'), '首班', false);
      const last = train(line, direction, official('last'), '末班', false);
      if (first) trips.push(first);
      if (last) trips.push(last);
      if (line.name === '滨海快线') {
        const direct = special(line, direction, path, /第一列\(直达\) (\d\d):(\d\d)/, '首班直达');
        const express = special(line, direction, path, /(?:第一列|第二列)\(大站\) (\d\d):(\d\d)/, '首班大站');
        if (direct) trips.push(direct);
        if (express) trips.push(express);
        continue;
      }
      if (last) {
        const end = last.calls[0].minute;
        const start = first?.calls[0].minute ?? path[0].calls[direction].first;
        for (let dep = Math.max(start ?? 390, 390); dep < Math.min(end, 1380); dep += headway(line, dep, weekday) ?? 10) {
          if (dep <= start || end - dep < 1) continue;
          const weight = (dep - start) / (end - start);
          const calls = last.calls.map((call, i) => ({
            station: call.station,
            minute: dep + (first ? (first.calls[i].minute - start) * (1 - weight) : 0) +
              (call.minute - end) * (first ? weight : 1),
          }));
          const item = train(line, direction, calls, '排班推算', true);
          if (item) trips.push(item);
        }
      }
      if (line.shortTerminal) {
        const idx = path.findIndex(stop => network.stations[stop.station].name === line.shortTerminal);
        const shortPath = direction === 0 ? path.slice(0, idx + 1) : path.slice(idx);
        const shortCalls = shortPath.map(stop => ({
          station: stop.station, minute: direction === 0 ? stop.shortLast : stop.shortFirst
        }));
        const shortTrip = train(line, direction, shortCalls, direction === 0 ? '区间末班' : '区间首班', false);
        if (shortTrip) trips.push(shortTrip);
      }
    }
  }
  return trips;
}

export function arrivals(trips, station, minute, lineId) {
  return trips.flatMap(trip => {
    if (lineId && trip.line !== lineId) return [];
    const call = trip.calls.find(c => c.station === station);
    return call && call.minute >= minute && call.minute <= minute + 45 ? [{ ...trip, minute: call.minute }] : [];
  }).sort((a, b) => a.minute - b.minute);
}

export function position(trip, minute, stations) {
  const { calls } = trip;
  if (minute < calls[0].minute || minute >= calls.at(-1).minute) return null;
  const n = calls.findIndex(call => call.minute > minute);
  const from = calls[n - 1], to = calls[n];
  const progress = (minute - from.minute) / (to.minute - from.minute);
  return stations[from.station].point.map((v, i) => v + (stations[to.station].point[i] - v) * progress);
}
