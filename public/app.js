const state = {
  snapshot: null,
  selectedBinId: 'node1',
};

const els = {
  streamBadge: document.getElementById('stream-badge'),
  btnSimStep: document.getElementById('btn-sim-step'),
  btnSimToggle: document.getElementById('btn-sim-toggle'),
  kpiTotal: document.getElementById('kpi-total'),
  kpiCritical: document.getElementById('kpi-critical'),
  kpiWarningSub: document.getElementById('kpi-warning-sub'),
  kpiAvg: document.getElementById('kpi-avg'),
  kpiAlerts: document.getElementById('kpi-alerts'),
  campusMap: document.getElementById('campus-map'),
  mapsLink: document.getElementById('maps-link'),
  trendTitle: document.getElementById('trend-title'),
  trendSubtitle: document.getElementById('trend-subtitle'),
  trendTtf: document.getElementById('trend-ttf'),
  trendChart: document.getElementById('trend-chart'),
  selectedMetrics: document.getElementById('selected-metrics'),
  binsGrid: document.getElementById('bins-grid'),
  alertsList: document.getElementById('alerts-list'),
  routeDistance: document.getElementById('route-distance'),
  routeList: document.getElementById('route-list'),
  telemetryForm: document.getElementById('telemetry-form'),
  formFeedback: document.getElementById('form-feedback'),
};

function formatEta(minutes) {
  if (minutes === null || minutes === undefined) return 'ETA: Stable';
  if (minutes === 0) return 'ETA: Full now';
  if (minutes < 60) return `ETA: ~${minutes} min`;
  const hrs = (minutes / 60).toFixed(1);
  return `ETA: ~${hrs} hr`;
}

function statusColor(status) {
  if (status === 'critical') return '#ef4444';
  if (status === 'warning') return '#f59e0b';
  return '#10b981';
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function render(snapshot) {
  state.snapshot = snapshot;
  const { summary, bins, alerts, route, depot, simulatorRunning } = snapshot;

  if (!bins.some((b) => b.id === state.selectedBinId) && bins.length > 0) {
    state.selectedBinId = bins[0].id;
  }

  els.btnSimToggle.textContent = simulatorRunning ? 'Pause Simulator' : 'Resume Simulator';

  els.kpiTotal.textContent = summary.totalBins;
  els.kpiCritical.textContent = summary.criticalCount;
  els.kpiWarningSub.textContent = `${summary.warningCount} warning (50–80%) • ${summary.normalCount} normal`;
  els.kpiAvg.textContent = `${summary.avgLevel}%`;
  els.kpiAlerts.textContent = summary.unacknowledgedAlerts;

  renderMap(bins, route, depot);
  renderBins(bins);
  renderSelectedTrend(bins);
  renderAlerts(alerts);
  renderRoute(route);
}

function renderMap(bins, route, depot) {
  const points = [depot, ...bins];
  const lats = points.map((p) => p.lat);
  const lons = points.map((p) => p.lon);
  const minLat = Math.min(...lats) - 0.0012;
  const maxLat = Math.max(...lats) + 0.0012;
  const minLon = Math.min(...lons) - 0.0015;
  const maxLon = Math.max(...lons) + 0.0015;

  const project = (p) => {
    const x = 50 + ((p.lon - minLon) / (maxLon - minLon || 1)) * 540;
    const y = 280 - ((p.lat - minLat) / (maxLat - minLat || 1)) * 240;
    return { x, y };
  };

  let svg = '';
  // Subtle grid lines
  for (let gx = 80; gx < 640; gx += 80) {
    svg += `<line x1="${gx}" y1="0" x2="${gx}" y2="320" stroke="#16223b" stroke-width="1" />`;
  }
  for (let gy = 60; gy < 320; gy += 60) {
    svg += `<line x1="0" y1="${gy}" x2="640" y2="${gy}" stroke="#16223b" stroke-width="1" />`;
  }

  // Draw optimized route polyline
  if (route && route.stops.length > 0) {
    const routePts = [depot, ...route.stops].map(project);
    const ptStr = routePts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    svg += `<polyline points="${ptStr}" fill="none" stroke="#38bdf8" stroke-width="2.5" stroke-dasharray="7 5" opacity="0.85" />`;
  }

  // Depot marker
  const dp = project(depot);
  svg += `
    <g transform="translate(${dp.x}, ${dp.y})">
      <rect x="-8" y="-8" width="16" height="16" rx="4" fill="#38bdf8" stroke="#06131f" stroke-width="2" />
      <text x="12" y="4" fill="#94a3b8" font-size="11" font-weight="600">Depot</text>
    </g>
  `;

  // Bin markers
  for (const bin of bins) {
    const pos = project(bin);
    const color = statusColor(bin.status);
    const isSelected = bin.id === state.selectedBinId;
    svg += `
      <g class="map-bin" data-bin-id="${escapeHtml(bin.id)}" transform="translate(${pos.x}, ${pos.y})" style="cursor:pointer">
        ${bin.status === 'critical' ? `<circle r="17" fill="${color}" opacity="0.22" />` : ''}
        ${isSelected ? `<circle r="14" fill="none" stroke="#38bdf8" stroke-width="2" />` : ''}
        <circle r="9" fill="${color}" stroke="#091020" stroke-width="2" />
        <text x="13" y="-2" fill="#e2e8f0" font-size="11" font-weight="600">${escapeHtml(bin.id)}</text>
        <text x="13" y="11" fill="#94a3b8" font-size="10">${bin.level.toFixed(0)}%</text>
      </g>
    `;
  }

  els.campusMap.innerHTML = svg;

  if (route && route.googleMapsUrl) {
    els.mapsLink.href = route.googleMapsUrl;
    els.mapsLink.classList.remove('hidden');
  } else {
    els.mapsLink.classList.add('hidden');
  }
}

function renderSelectedTrend(bins) {
  const bin = bins.find((b) => b.id === state.selectedBinId) || bins[0];
  if (!bin) return;

  els.trendTitle.textContent = `${bin.name} — Fill History`;
  els.trendSubtitle.textContent = `${bin.zone} • Source: ${bin.source.toUpperCase()} • Depth ${bin.binDepthCm} cm`;
  els.trendTtf.textContent = formatEta(bin.timeToFullMin);

  els.selectedMetrics.innerHTML = `
    <span>Distance: <strong>${bin.distanceCm} cm</strong></span>
    <span>Temp: <strong>${bin.temp} °C</strong></span>
    <span>Humidity: <strong>${bin.hum}%</strong></span>
    <span>MQ-135 Odor: <strong>${bin.gas} ppm</strong></span>
    <span>Battery: <strong>${bin.batteryV} V ${bin.solarCharging ? '☀' : ''}</strong></span>
  `;

  const history = bin.history || [];
  const W = 560;
  const H = 240;
  const padL = 42;
  const padR = 18;
  const padT = 18;
  const padB = 28;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  let svg = '';
  // Y grid (0, 25, 50, 80, 100)
  for (const val of [0, 25, 50, 80, 100]) {
    const y = padT + plotH - (val / 100) * plotH;
    const isAlertLine = val === 80;
    svg += `<line x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" stroke="${isAlertLine ? '#ef4444' : '#1b2944'}" stroke-dasharray="${isAlertLine ? '5 4' : 'none'}" stroke-width="1" />`;
    svg += `<text x="${padL - 8}" y="${y + 4}" text-anchor="end" fill="${isAlertLine ? '#f87171' : '#94a3b8'}" font-size="10">${val}%</text>`;
  }

  if (history.length >= 2) {
    const pts = history.map((h, idx) => {
      const x = padL + (idx / (history.length - 1)) * plotW;
      const y = padT + plotH - (h.level / 100) * plotH;
      return { x, y, level: h.level };
    });
    const poly = pts.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
    svg += `<polyline points="${poly}" fill="none" stroke="#38bdf8" stroke-width="2.5" />`;
    const last = pts[pts.length - 1];
    svg += `<circle cx="${last.x}" cy="${last.y}" r="4.5" fill="${statusColor(bin.status)}" stroke="#091020" stroke-width="1.5" />`;
  }

  els.trendChart.innerHTML = svg;
}

function renderBins(bins) {
  els.binsGrid.innerHTML = bins
    .map((bin) => {
      const isSelected = bin.id === state.selectedBinId;
      return `
        <article class="bin-card ${isSelected ? 'selected' : ''}" data-bin-id="${escapeHtml(bin.id)}">
          <div class="bin-card-top">
            <div>
              <div class="bin-name">${escapeHtml(bin.name)}</div>
              <div class="bin-zone">${escapeHtml(bin.zone)} (${escapeHtml(bin.id)})</div>
            </div>
            <span class="status-dot status-${bin.status}">${bin.status}</span>
          </div>

          <div class="level-row">
            <span class="level-big">${bin.level.toFixed(1)}%</span>
            <span class="bin-zone">${bin.distanceCm} cm from lid</span>
          </div>

          <div class="progress-track">
            <div class="progress-fill fill-${bin.status}" style="width:${bin.level}%"></div>
          </div>

          <div class="sensor-grid">
            <span>Temp: <strong>${bin.temp}°C</strong></span>
            <span>Hum: <strong>${bin.hum}%</strong></span>
            <span>Odor: <strong>${bin.gas} ppm</strong></span>
            <span>${formatEta(bin.timeToFullMin)}</span>
          </div>

          <div class="bin-actions">
            <button class="btn btn-small btn-secondary" data-action="fill" data-bin-id="${escapeHtml(bin.id)}" type="button">
              +15% Fill
            </button>
            <button class="btn btn-small btn-success" data-action="collect" data-bin-id="${escapeHtml(bin.id)}" type="button">
              Mark Collected
            </button>
          </div>
        </article>
      `;
    })
    .join('');
}

function renderAlerts(alerts) {
  if (!alerts.length) {
    els.alertsList.innerHTML = '<li class="list-item"><span>No overflow alerts yet.</span></li>';
    return;
  }

  els.alertsList.innerHTML = alerts
    .slice(0, 12)
    .map((a) => {
      const timeStr = new Date(a.createdAt).toLocaleTimeString();
      return `
        <li class="list-item ${a.acknowledged ? 'ack' : ''}">
          <div>
            <div>${escapeHtml(a.message)}</div>
            <small class="bin-zone">${timeStr} • MQ-135: ${a.gas} ppm</small>
          </div>
          ${
            a.acknowledged
              ? '<span class="pill">Acked</span>'
              : `<button class="btn btn-small btn-secondary" data-action="ack" data-alert-id="${a.id}" type="button">Acknowledge</button>`
          }
        </li>
      `;
    })
    .join('');
}

function renderRoute(route) {
  els.routeDistance.textContent = `${route.totalDistanceKm.toFixed(2)} km`;
  if (!route.stops.length) {
    els.routeList.innerHTML = '<li class="list-item">All bins are below 50% capacity. No pickup needed.</li>';
    return;
  }

  els.routeList.innerHTML = route.stops
    .map(
      (stop) => `
      <li class="list-item">
        <div>
          <strong>${escapeHtml(stop.name)}</strong>
          <div class="bin-zone">${escapeHtml(stop.zone)} • Leg: ${stop.legDistanceKm} km</div>
        </div>
        <span class="status-dot status-${stop.level > 80 ? 'critical' : 'warning'}">${stop.level.toFixed(0)}%</span>
      </li>
    `
    )
    .join('');
}

async function postJson(url, body = {}) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  return res.json();
}

// Event Delegation
els.binsGrid.addEventListener('click', async (e) => {
  const actionBtn = e.target.closest('button[data-action]');
  if (actionBtn) {
    e.stopPropagation();
    const { action, binId } = actionBtn.dataset;
    if (action === 'collect') {
      await postJson(`/api/bins/${encodeURIComponent(binId)}/collect`);
    } else if (action === 'fill') {
      await postJson(`/api/bins/${encodeURIComponent(binId)}/simulate-fill`);
    }
    return;
  }

  const card = e.target.closest('.bin-card[data-bin-id]');
  if (card && state.snapshot) {
    state.selectedBinId = card.dataset.binId;
    render(state.snapshot);
  }
});

els.campusMap.addEventListener('click', (e) => {
  const marker = e.target.closest('.map-bin[data-bin-id]');
  if (marker && state.snapshot) {
    state.selectedBinId = marker.dataset.binId;
    render(state.snapshot);
  }
});

els.alertsList.addEventListener('click', async (e) => {
  const btn = e.target.closest('button[data-action="ack"]');
  if (!btn) return;
  await postJson(`/api/alerts/${btn.dataset.alertId}/ack`);
});

els.btnSimToggle.addEventListener('click', () => postJson('/api/simulator/toggle'));
els.btnSimStep.addEventListener('click', () => postJson('/api/simulator/step'));

els.telemetryForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const fd = new FormData(els.telemetryForm);
  const payload = {
    binId: fd.get('binId').trim(),
    distanceCm: Number(fd.get('distanceCm')),
    temp: Number(fd.get('temp')),
    hum: Number(fd.get('hum')),
    gas: Number(fd.get('gas')),
  };

  const result = await postJson('/api/telemetry', payload);
  if (result.ok) {
    state.selectedBinId = result.bin.id;
    els.formFeedback.textContent = `Ingested ${result.bin.id}: ${result.bin.level}% (${result.bin.distanceCm} cm)`;
  } else {
    els.formFeedback.textContent = `Error: ${result.error || 'Failed to send'}`;
  }
});

function connectStream() {
  const ev = new EventSource('/api/stream');
  ev.onopen = () => {
    els.streamBadge.textContent = 'Live Telemetry';
    els.streamBadge.className = 'badge badge-live';
  };
  ev.onmessage = (msg) => {
    const data = JSON.parse(msg.data);
    render(data);
  };
  ev.onerror = () => {
    els.streamBadge.textContent = 'Reconnecting…';
    els.streamBadge.className = 'badge badge-connecting';
  };
}

fetch('/api/bins')
  .then((r) => r.json())
  .then(render)
  .finally(connectStream);
