"use strict";
/* Renders the diary route on a Leaflet map + elevation profile canvas. */
(function () {
  var el = document.getElementById("trek-map");
  if (!el || typeof L === "undefined") return;

  var map = L.map("trek-map", { scrollWheelZoom: false });
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 17,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  L.tileLayer("https://tiles.opentopomap.org/{z}/{x}/{y}.png", {
    maxZoom: 15, opacity: 0.35
  }).addTo(map);

  var photos = [];
  try { photos = JSON.parse(el.getAttribute("data-photos") || "[]"); } catch (e) {}

  fetch(el.getAttribute("data-geojson-url"))
    .then(function (r) { if (!r.ok) throw new Error("no route"); return r.json(); })
    .then(function (feature) {
      var coords = feature.geometry.coordinates; // [lng, lat, ele]
      var latlngs = coords.map(function (c) { return [c[1], c[0]]; });

      var line = L.polyline(latlngs, { color: "#c96f4f", weight: 4, opacity: 0.9 }).addTo(map);
      L.polyline(latlngs, { color: "#ffffff", weight: 8, opacity: 0.5 }).addTo(map).bringToBack();
      map.fitBounds(line.getBounds(), { padding: [30, 30] });

      // start / end markers
      L.circleMarker(latlngs[0], { radius: 8, color: "#214f43", fillColor: "#2d6a59", fillOpacity: 1 })
        .addTo(map).bindTooltip("Start");
      L.circleMarker(latlngs[latlngs.length - 1], { radius: 8, color: "#8a6420", fillColor: "#d39b45", fillOpacity: 1 })
        .addTo(map).bindTooltip("End");

      // photo markers
      photos.forEach(function (p) {
        var icon = L.divIcon({
          className: "",
          html: '<div style="width:34px;height:34px;border-radius:50%;border:3px solid #fff;box-shadow:0 2px 8px rgba(0,0,0,.35);overflow:hidden;background:#eee;">' +
                '<img src="' + p.url + '" style="width:100%;height:100%;object-fit:cover;"></div>',
          iconSize: [34, 34],
          iconAnchor: [17, 17]
        });
        L.marker([p.lat, p.lng], { icon: icon })
          .addTo(map)
          .bindPopup(
            '<img src="' + p.url + '" style="width:220px;border-radius:8px;display:block;">' +
            (p.caption ? '<div style="padding-top:6px;font-size:12px;">' + p.caption + "</div>" : "")
          );
      });

      drawElevation(coords);
    })
    .catch(function () {
      el.style.display = "none";
    });

  function drawElevation(coords) {
    var canvas = document.getElementById("elev-canvas");
    if (!canvas) return;
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth || canvas.parentElement.clientWidth;
    var h = 160;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    var ctx = canvas.getContext("2d");
    ctx.scale(dpr, dpr);

    // cumulative distance + elevations
    function hav(a, b) {
      var R = 6371, dLat = (b[1] - a[1]) * Math.PI / 180, dLon = (b[0] - a[0]) * Math.PI / 180;
      var x = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(a[1] * Math.PI / 180) * Math.cos(b[1] * Math.PI / 180) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
      return 2 * R * Math.asin(Math.sqrt(x));
    }
    var dist = [0];
    for (var i = 1; i < coords.length; i++) dist.push(dist[i - 1] + hav(coords[i - 1], coords[i]));
    var eles = coords.map(function (c) { return c[2] || 0; });
    var minE = Math.min.apply(null, eles), maxE = Math.max.apply(null, eles);
    if (maxE - minE < 10) { maxE += 50; minE -= 10; }
    var totalD = dist[dist.length - 1] || 1;

    var padL = 44, padB = 22, padT = 12, padR = 10;
    var plotW = w - padL - padR, plotH = h - padT - padB;

    function X(d) { return padL + (d / totalD) * plotW; }
    function Y(e) { return padT + (1 - (e - minE) / (maxE - minE)) * plotH; }

    // grid + labels
    ctx.font = "11px 'DM Sans', sans-serif";
    ctx.fillStyle = "#6a7772";
    ctx.strokeStyle = "rgba(23,49,43,0.1)";
    for (var g = 0; g <= 3; g++) {
      var ev = minE + ((maxE - minE) * g) / 3;
      var y = Y(ev);
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(w - padR, y); ctx.stroke();
      ctx.fillText(Math.round(ev) + " m", 2, y + 4);
    }
    for (var k = 0; k <= 4; k++) {
      var dv = (totalD * k) / 4;
      ctx.fillText(dv.toFixed(dv < 10 ? 1 : 0) + " km", X(dv) - 10, h - 6);
    }

    // area fill
    ctx.beginPath();
    ctx.moveTo(X(dist[0]), Y(eles[0]));
    for (var j = 1; j < coords.length; j++) ctx.lineTo(X(dist[j]), Y(eles[j]));
    ctx.lineTo(X(totalD), padT + plotH);
    ctx.lineTo(padL, padT + plotH);
    ctx.closePath();
    var grad = ctx.createLinearGradient(0, padT, 0, padT + plotH);
    grad.addColorStop(0, "rgba(201,111,79,0.45)");
    grad.addColorStop(1, "rgba(201,111,79,0.05)");
    ctx.fillStyle = grad;
    ctx.fill();

    // line
    ctx.beginPath();
    ctx.moveTo(X(dist[0]), Y(eles[0]));
    for (var m = 1; m < coords.length; m++) ctx.lineTo(X(dist[m]), Y(eles[m]));
    ctx.strokeStyle = "#c96f4f";
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }
})();
