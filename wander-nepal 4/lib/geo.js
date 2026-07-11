"use strict";
/**
 * Parse GPX / KML / KMZ route files into GeoJSON with distance & elevation stats.
 * Pure JS — no native dependencies.
 */
const { XMLParser } = require("fast-xml-parser");
const AdmZip = require("adm-zip");

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@_",
  removeNSPrefix: true // gx:coord -> coord, etc.
});

function asArray(x) {
  if (x === undefined || x === null) return [];
  return Array.isArray(x) ? x : [x];
}

function haversineKm(lat1, lon1, lat2, lon2) {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/* ---------- GPX ---------- */
function parseGpxPoints(xmlObj) {
  const gpx = xmlObj.gpx || {};
  const points = [];
  for (const trk of asArray(gpx.trk)) {
    for (const seg of asArray(trk.trkseg)) {
      for (const pt of asArray(seg.trkpt)) {
        points.push({
          lat: parseFloat(pt["@_lat"]),
          lon: parseFloat(pt["@_lon"]),
          ele: pt.ele !== undefined ? parseFloat(pt.ele) : null,
          time: pt.time || null
        });
      }
    }
  }
  if (points.length === 0) {
    for (const rte of asArray(gpx.rte)) {
      for (const pt of asArray(rte.rtept)) {
        points.push({
          lat: parseFloat(pt["@_lat"]),
          lon: parseFloat(pt["@_lon"]),
          ele: pt.ele !== undefined ? parseFloat(pt.ele) : null,
          time: pt.time || null
        });
      }
    }
  }
  return points;
}

/* ---------- KML ---------- */
function collectPlacemarks(node, out) {
  if (!node || typeof node !== "object") return;
  for (const pm of asArray(node.Placemark)) out.push(pm);
  for (const folder of asArray(node.Folder)) collectPlacemarks(folder, out);
  for (const doc of asArray(node.Document)) collectPlacemarks(doc, out);
}

function parseKmlPoints(xmlObj) {
  const kml = xmlObj.kml || xmlObj;
  const placemarks = [];
  collectPlacemarks(kml, placemarks);

  const points = [];
  for (const pm of placemarks) {
    // LineString coordinates: "lon,lat,ele lon,lat,ele ..."
    const lines = [
      ...asArray(pm.LineString),
      ...asArray(pm.MultiGeometry?.LineString)
    ];
    for (const ls of lines) {
      const coordText = typeof ls.coordinates === "string" ? ls.coordinates : "";
      for (const chunk of coordText.trim().split(/\s+/)) {
        const [lon, lat, ele] = chunk.split(",").map(parseFloat);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          points.push({ lat, lon, ele: Number.isFinite(ele) ? ele : null, time: null });
        }
      }
    }
    // gx:Track: <when> + <coord>lon lat ele</coord> (namespace stripped)
    for (const track of asArray(pm.Track)) {
      const whens = asArray(track.when);
      const coords = asArray(track.coord);
      coords.forEach((c, i) => {
        const [lon, lat, ele] = String(c).trim().split(/\s+/).map(parseFloat);
        if (Number.isFinite(lat) && Number.isFinite(lon)) {
          points.push({ lat, lon, ele: Number.isFinite(ele) ? ele : null, time: whens[i] || null });
        }
      });
    }
  }
  return points;
}

/* ---------- shared ---------- */
function buildResult(points, name) {
  const valid = points.filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon));
  if (valid.length < 2) throw new Error("No route line found in the file.");

  let distance = 0;
  let gain = 0;
  let min = Infinity;
  let max = -Infinity;
  let hasEle = false;

  for (let i = 0; i < valid.length; i++) {
    const p = valid[i];
    if (p.ele !== null && Number.isFinite(p.ele)) {
      hasEle = true;
      if (p.ele < min) min = p.ele;
      if (p.ele > max) max = p.ele;
      if (i > 0 && valid[i - 1].ele !== null) {
        const d = p.ele - valid[i - 1].ele;
        if (d > 0) gain += d;
      }
    }
    if (i > 0) distance += haversineKm(valid[i - 1].lat, valid[i - 1].lon, p.lat, p.lon);
  }

  const coordTimes = valid.map((p) => p.time);
  const hasTimes = coordTimes.some(Boolean);

  return {
    geojson: {
      type: "Feature",
      properties: { name: name || "Route", coordTimes: hasTimes ? coordTimes : [] },
      geometry: {
        type: "LineString",
        coordinates: valid.map((p) => [
          Math.round(p.lon * 1e6) / 1e6,
          Math.round(p.lat * 1e6) / 1e6,
          p.ele !== null && Number.isFinite(p.ele) ? Math.round(p.ele * 10) / 10 : 0
        ])
      }
    },
    stats: {
      points: valid.length,
      distance_km: Math.round(distance * 10) / 10,
      elev_min: hasEle ? Math.round(min) : 0,
      elev_max: hasEle ? Math.round(max) : 0,
      elev_gain: hasEle ? Math.round(gain) : 0,
      has_times: hasTimes ? 1 : 0
    }
  };
}

/**
 * @param {Buffer} buffer file contents
 * @param {string} filename original filename (extension decides the parser)
 */
function parseRouteFile(buffer, filename) {
  const ext = String(filename).toLowerCase().split(".").pop();
  let xmlText;
  let format = ext;

  if (ext === "kmz") {
    const zip = new AdmZip(buffer);
    const entry =
      zip.getEntries().find((e) => e.entryName.toLowerCase().endsWith(".kml")) || null;
    if (!entry) throw new Error("No KML file found inside the KMZ archive.");
    xmlText = entry.getData().toString("utf8");
    format = "kmz";
  } else {
    xmlText = buffer.toString("utf8");
  }

  const xmlObj = parser.parse(xmlText);
  let points;
  if (ext === "gpx") {
    points = parseGpxPoints(xmlObj);
  } else if (ext === "kml" || ext === "kmz") {
    points = parseKmlPoints(xmlObj);
  } else {
    throw new Error("Unsupported file type. Please upload GPX, KML or KMZ.");
  }
  const result = buildResult(points, filename.replace(/\.[^.]+$/, ""));
  result.format = format;
  return result;
}

/** Find the [lng, lat] on a route nearest to a timestamp (for photo auto-placement). */
function locateByTime(geojson, isoTime) {
  const times = geojson?.properties?.coordTimes || [];
  if (!times.length || !isoTime) return null;
  const target = Date.parse(isoTime);
  if (!Number.isFinite(target)) return null;
  let best = -1;
  let bestDiff = Infinity;
  times.forEach((t, i) => {
    const v = Date.parse(t);
    if (Number.isFinite(v)) {
      const diff = Math.abs(v - target);
      if (diff < bestDiff) { bestDiff = diff; best = i; }
    }
  });
  if (best === -1 || bestDiff > 1000 * 60 * 60 * 6) return null; // ignore >6h mismatch
  const c = geojson.geometry.coordinates[best];
  return { lng: c[0], lat: c[1] };
}

module.exports = { parseRouteFile, locateByTime, haversineKm };
