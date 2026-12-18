/**
 * Pure analytics & calibration helpers for Smart Waste Management.
 */

const DEFAULT_DEPTH_CM = 30;
const DEFAULT_OFFSET_CM = 2;

/**
 * Convert ultrasonic distance (cm) to fill level percentage [0..100].
 * Mirrors the ESP32 firmware formula with sensor offset and clamping.
 */
function calculateFillLevel(distanceCm, binDepthCm = DEFAULT_DEPTH_CM, sensorOffsetCm = DEFAULT_OFFSET_CM) {
  if (typeof distanceCm !== 'number' || Number.isNaN(distanceCm) || distanceCm < 0) {
    return null;
  }
  const effectiveDepth = binDepthCm - sensorOffsetCm > 0 ? binDepthCm - sensorOffsetCm : binDepthCm;
  const adjustedDist = distanceCm - sensorOffsetCm;
  const rawPct = 100 - (adjustedDist / effectiveDepth) * 100;
  return Math.max(0, Math.min(100, Number(rawPct.toFixed(1))));
}

/**
 * Map fill percentage to status tier matching Step 9 map thresholds.
 */
function classifyStatus(levelPct) {
  if (levelPct > 80) return 'critical';
  if (levelPct >= 50) return 'warning';
  return 'normal';
}

/**
 * Estimate minutes until a bin reaches 100% using least-squares linear regression
 * over recent fill-level history after the most recent collection drop.
 * Returns null if fill rate is flat/negative or insufficient data exists.
 */
function estimateTimeToFullMinutes(history) {
  if (!Array.isArray(history) || history.length < 2) return null;

  // Use only samples since the last major drop (bin collection reset)
  let startIdx = 0;
  for (let i = 1; i < history.length; i++) {
    if (history[i].level < history[i - 1].level - 15) {
      startIdx = i;
    }
  }

  const segment = history.slice(startIdx);
  if (segment.length < 2) return null;

  const latest = segment[segment.length - 1];
  if (latest.level >= 100) return 0;

  const t0 = segment[0].timestamp;
  const points = segment.map((pt) => ({
    xMin: (pt.timestamp - t0) / 60000,
    y: pt.level,
  }));

  const n = points.length;
  let sumX = 0;
  let sumY = 0;
  let sumXY = 0;
  let sumXX = 0;

  for (const p of points) {
    sumX += p.xMin;
    sumY += p.y;
    sumXY += p.xMin * p.y;
    sumXX += p.xMin * p.xMin;
  }

  const denom = n * sumXX - sumX * sumX;
  if (Math.abs(denom) < 1e-9) return null;

  const slopePerMin = (n * sumXY - sumX * sumY) / denom;
  if (slopePerMin <= 0.01) return null;

  const remainingPct = 100 - latest.level;
  return Math.max(1, Math.round(remainingPct / slopePerMin));
}

/**
 * Haversine distance between two lat/lon coordinates in kilometers.
 */
function haversineKm(a, b) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h =
    sinLat * sinLat +
    Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * sinLon * sinLon;
  return 2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

/**
 * Compute a greedy nearest-neighbor collection route starting from depot
 * for all bins at or above minLevelPct (default 50%).
 */
function optimizePickupRoute(bins, depot, minLevelPct = 50) {
  const candidates = bins.filter((b) => b.level >= minLevelPct);
  if (candidates.length === 0) {
    return {
      stops: [],
      totalDistanceKm: 0,
      googleMapsUrl: null,
    };
  }

  const remaining = [...candidates];
  const stops = [];
  let current = depot;
  let totalKm = 0;

  while (remaining.length > 0) {
    let bestIdx = 0;
    let bestDist = Infinity;

    for (let i = 0; i < remaining.length; i++) {
      const d = haversineKm(current, remaining[i]);
      // Prioritize critical (>80%) bins slightly when distances are close
      const priorityWeight = remaining[i].level > 80 ? 0.75 : 1.0;
      if (d * priorityWeight < bestDist) {
        bestDist = d * priorityWeight;
        bestIdx = i;
      }
    }

    const next = remaining.splice(bestIdx, 1)[0];
    const legKm = haversineKm(current, next);
    totalKm += legKm;
    stops.push({
      id: next.id,
      name: next.name,
      zone: next.zone,
      level: next.level,
      lat: next.lat,
      lon: next.lon,
      legDistanceKm: Number(legKm.toFixed(3)),
    });
    current = next;
  }

  const origin = `${depot.lat},${depot.lon}`;
  const destination = `${stops[stops.length - 1].lat},${stops[stops.length - 1].lon}`;
  const waypoints = stops
    .slice(0, -1)
    .map((s) => `${s.lat},${s.lon}`)
    .join('|');
  const googleMapsUrl =
    `https://www.google.com/maps/dir/?api=1&origin=${encodeURIComponent(origin)}` +
    `&destination=${encodeURIComponent(destination)}` +
    (waypoints ? `&waypoints=${encodeURIComponent(waypoints)}` : '');

  return {
    stops,
    totalDistanceKm: Number(totalKm.toFixed(3)),
    googleMapsUrl,
  };
}

module.exports = {
  calculateFillLevel,
  classifyStatus,
  estimateTimeToFullMinutes,
  haversineKm,
  optimizePickupRoute,
};
