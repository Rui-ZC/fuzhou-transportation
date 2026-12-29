import { hhmm } from './timetable.js';

export function renderChart(canvas, line, stations, trips, direction, time, follow, selected, scale = 1) {
  const context = canvas.getContext('2d');
  const stops = direction ? line.stops.slice().reverse() : line.stops;
  const height = stops.length * 22 + 35;
  const width = Math.max(590, (canvas.parentElement.clientWidth - 20) * scale);
  const dpr = window.devicePixelRatio || 1;
  canvas.style.width = width + 'px';
  canvas.style.height = height + 'px';
  canvas.width = width * dpr; canvas.height = height * dpr;
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  const left = 112, right = 18, top = 23;
  const start = follow ? Math.round((time - 45) / 15) * 15 : 330;
  const end = follow ? start + 120 : 1500;
  const x = minute => left + (minute - start) / (end - start) * (width - left - right);
  const y = index => top + index * 22;
  const index = new Map(stops.map((stop, i) => [stop.station, i]));
  context.font = '11px "Microsoft YaHei", sans-serif';
  context.textBaseline = 'middle';
  for (const [i, stop] of stops.entries()) {
    if (stop.station === selected) {
      context.fillStyle = '#eaf4f5';
      context.fillRect(0, y(i) - 10, width, 20);
    }
    context.fillStyle = '#425e70';
    context.fillText(stations[stop.station].name.slice(0, 13), 4, y(i), left - 12);
    context.strokeStyle = '#e2e9ee';
    context.beginPath(); context.moveTo(left, y(i)); context.lineTo(width - right, y(i)); context.stroke();
  }
  const tick = follow ? 15 : (width > 900 ? 60 : 120);
  for (let minute = Math.ceil(start / tick) * tick; minute <= end; minute += tick) {
    context.fillStyle = '#49687a';
    context.fillText(hhmm(minute).replace('次日 ', ''), x(minute) - 12, 9);
    context.strokeStyle = '#dde7ec';
    context.beginPath(); context.moveTo(x(minute), top); context.lineTo(x(minute), y(stops.length - 1)); context.stroke();
  }
  context.save();
  context.beginPath(); context.rect(left, 15, width - left - right, height - 15); context.clip();
  context.strokeStyle = line.color;
  for (const trip of trips) {
    if (trip.line !== line.id || trip.direction !== direction) continue;
    context.globalAlpha = trip.estimated ? .34 : .96;
    context.lineWidth = trip.estimated ? 1 : 1.6;
    context.setLineDash(trip.estimated ? [2, 3] : []);
    context.beginPath();
    trip.calls.forEach((call, i) => {
      const px = x(call.minute), py = y(index.get(call.station));
      if (i) context.lineTo(px, py); else context.moveTo(px, py);
    });
    context.stroke();
  }
  context.globalAlpha = 1;
  context.setLineDash([]);
  if (time >= start && time <= end) {
    context.strokeStyle = '#113a4a';
    context.lineWidth = 2;
    context.beginPath(); context.moveTo(x(time), 17); context.lineTo(x(time), y(stops.length - 1)); context.stroke();
  }
  context.restore();
}
