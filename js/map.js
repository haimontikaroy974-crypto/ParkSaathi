// ---------- Settings ----------
const FRESH_MINUTES = 15;                 // freshness period (from the PRD)
const NAGPUR_CENTER = [21.1458, 79.0882];

let map, markersLayer;
let areas = [];                           // all verified parking areas
let markerById = {};
let refPoint = null;                      // {lat, lng, label} destination or user location
let refMarker = null;
let textQuery = "";                       // fallback text search

// ---------- Helpers ----------
function esc(value) {
  // Prevents HTML injection from database text
  return String(value ?? "").replace(/[&<>"']/g, c => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]
  ));
}

function minutesAgo(iso) {
  if (!iso) return Infinity;
  return (Date.now() - new Date(iso).getTime()) / 60000;
}

function timeAgoText(iso) {
  const m = minutesAgo(iso);
  if (m === Infinity) return "Never verified";
  if (m < 1) return "Just now";
  if (m < 60) return Math.floor(m) + " min ago";
  if (m < 1440) return Math.floor(m / 60) + " hr ago";
  return Math.floor(m / 1440) + " day(s) ago";
}

function distanceKm(lat1, lon1, lat2, lon2) {
  const R = 6371, rad = d => d * Math.PI / 180;
  const dLat = rad(lat2 - lat1), dLon = rad(lon2 - lon1);
  const a = Math.sin(dLat / 2) ** 2 +
            Math.cos(rad(lat1)) * Math.cos(rad(lat2)) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

// Decides the label/colour. Unknown or old data is NEVER shown as available.
function getStatus(a) {
  if (a.availability_status === "unavailable") {
    return { key: "unavailable", label: "Unavailable", color: "red", pin: "!", fresh: true };
  }
  if (a.availability_status === "unknown" || a.available_spaces === null) {
    return { key: "unknown", label: "Unknown", color: "grey", pin: "?", fresh: false };
  }
  if (minutesAgo(a.last_verified_at) > FRESH_MINUTES) {
    return { key: "stale", label: "Outdated", color: "grey", pin: "?", fresh: false };
  }
  if (a.availability_status === "full" || a.available_spaces === 0) {
    return { key: "full", label: "Full", color: "red", pin: "0", fresh: true };
  }
  if (a.availability_status === "limited") {
    return { key: "limited", label: "Limited", color: "orange", pin: String(a.available_spaces), fresh: true };
  }
  return { key: "available", label: "Available", color: "green", pin: String(a.available_spaces), fresh: true };
}

function vehicleText(a) {
  return (a.vehicle_types || []).map(v => v === "two-wheeler" ? "Two-wheeler" : "Car").join(", ") || "Not specified";
}

function directionsUrl(a) {
  return `https://www.google.com/maps/dir/?api=1&destination=${a.latitude},${a.longitude}`;
}

// ---------- Map setup ----------
function initMap() {
  map = L.map("map").setView(NAGPUR_CENTER, 13);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors'
  }).addTo(map);
  markersLayer = L.layerGroup().addTo(map);
}

// ---------- Load data ----------
async function loadAreas() {
  const msg = document.getElementById("status-msg");
  const { data, error } = await db.from("parking_areas").select("*").order("name");
  if (error) {
    msg.textContent = "Could not load parking data. Please check your connection and try again.";
    console.error(error);
    return;
  }
  areas = (data || []).filter(a => a.verification_status === "verified");
  render(false);
}

// ---------- Filtering + rendering ----------
function getFiltered() {
  const vehicle = document.getElementById("vehicle-filter").value;
  const avail = document.getElementById("avail-filter").value;
  const maxDist = parseFloat(document.getElementById("dist-filter").value);

  let list = areas.map(a => {
    const status = getStatus(a);
    const dist = refPoint ? distanceKm(refPoint.lat, refPoint.lng, a.latitude, a.longitude) : null;
    return { a, status, dist };
  });

  if (textQuery) {
    const q = textQuery.toLowerCase();
    list = list.filter(x =>
      [x.a.name, x.a.locality, x.a.address].join(" ").toLowerCase().includes(q));
  }
  if (vehicle !== "all") list = list.filter(x => (x.a.vehicle_types || []).includes(vehicle));
  if (avail === "spaces") list = list.filter(x => x.status.fresh && ["available", "limited"].includes(x.status.key));
  if (avail === "fresh") list = list.filter(x => x.status.fresh);
  if (refPoint && maxDist > 0) list = list.filter(x => x.dist <= maxDist);

  list.sort((p, q) => refPoint ? p.dist - q.dist : p.a.name.localeCompare(q.a.name));
  return list;
}

function popupHtml(x) {
  const a = x.a, s = x.status;
  const spaces = s.key === "stale" || s.key === "unknown"
    ? "Not reliably known"
    : `${a.available_spaces} of ${a.total_capacity}`;
  return `
    <div class="popup">
      <h3>${esc(a.name)}</h3>
      <p><span class="badge ${s.color}">${s.label}</span> Verified location</p>
      <p><strong>Spaces:</strong> ${esc(spaces)} (capacity ${a.total_capacity})</p>
      <p><strong>Vehicles:</strong> ${esc(vehicleText(a))}</p>
      <p><strong>Restrictions:</strong> ${esc(a.parking_restrictions || "None listed")}</p>
      <p><strong>Last updated:</strong> ${esc(timeAgoText(a.last_verified_at))}</p>
      ${x.dist !== null ? `<p><strong>Distance:</strong> ${x.dist.toFixed(1)} km</p>` : ""}
      <p class="warn">Availability can change before you arrive. Check restrictions before entering the lane.</p>
      <a class="btn" href="${directionsUrl(a)}" target="_blank" rel="noopener">Get Directions</a>
      <a class="btn alt" href="report-parking.html?area=${encodeURIComponent(a.id)}">Report update</a>
    </div>`;
}

function render(fitMap) {
  const list = getFiltered();
  const results = document.getElementById("results");
  const msg = document.getElementById("status-msg");

  markersLayer.clearLayers();
  markerById = {};
  results.innerHTML = "";

  list.forEach(x => {
    const icon = L.divIcon({
      className: "",
      html: `<div class="pin ${x.status.color}"><span>${esc(x.status.pin)}</span></div>`,
      iconSize: [34, 34],
      iconAnchor: [17, 34],
      popupAnchor: [0, -32]
    });
    const marker = L.marker([x.a.latitude, x.a.longitude], {
      icon,
      title: `${x.a.name} - ${x.status.label}`,
      alt: `${x.a.name} - ${x.status.label}`
    }).bindPopup(popupHtml(x));
    marker.addTo(markersLayer);
    markerById[x.a.id] = marker;

    const li = document.createElement("li");
    li.tabIndex = 0;
    li.innerHTML = `
      <div class="r-name">${esc(x.a.name)}</div>
      <div class="r-line">
        <span class="badge ${x.status.color}">${x.status.label}</span>
        ${x.status.key === "stale" || x.status.key === "unknown"
          ? "Spaces unknown"
          : x.a.available_spaces + " of " + x.a.total_capacity + " free"}
      </div>
      <div class="r-line">
        ${x.dist !== null ? x.dist.toFixed(1) + " km away &middot; " : ""}
        ${esc(vehicleText(x.a))} &middot; Updated ${esc(timeAgoText(x.a.last_verified_at))}
      </div>`;
    const open = () => {
      map.flyTo([x.a.latitude, x.a.longitude], 16);
      markerById[x.a.id].openPopup();
    };
    li.addEventListener("click", open);
    li.addEventListener("keydown", e => { if (e.key === "Enter") open(); });
    results.appendChild(li);
  });

  msg.textContent = list.length
    ? `${list.length} parking area(s) found.`
    : "No parking areas match your search and filters.";

  document.getElementById("ref-info").textContent = refPoint
    ? `Distances measured from: ${refPoint.label}`
    : "Search a destination or use your location to see distances.";

  if (fitMap && list.length) {
    const pts = list.map(x => [x.a.latitude, x.a.longitude]);
    if (refPoint) pts.push([refPoint.lat, refPoint.lng]);
    map.fitBounds(pts, { padding: [40, 40], maxZoom: 16 });
  }
}

// ---------- Reference point (destination / my location) ----------
function setRefPoint(lat, lng, label) {
  refPoint = { lat, lng, label };
  if (refMarker) map.removeLayer(refMarker);
  refMarker = L.circleMarker([lat, lng], {
    radius: 9, color: "#0b5cad", fillColor: "#0b5cad", fillOpacity: 0.8
  }).addTo(map).bindTooltip(label);
}

async function searchDestination() {
  const q = document.getElementById("search-input").value.trim();
  const msg = document.getElementById("status-msg");
  textQuery = "";

  if (!q) {
    refPoint = null;
    if (refMarker) { map.removeLayer(refMarker); refMarker = null; }
    render(true);
    return;
  }

  msg.textContent = "Searching...";
  try {
    // Free OpenStreetMap geocoder, limited to the Nagpur area
    const url = "https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=in" +
      "&viewbox=78.95,21.25,79.2,21.03&bounded=1&q=" + encodeURIComponent(q + ", Nagpur");
    const res = await fetch(url);
    const places = await res.json();
    if (places.length) {
      setRefPoint(parseFloat(places[0].lat), parseFloat(places[0].lon), q);
      render(true);
      return;
    }
  } catch (e) {
    console.error(e);
  }
  // Fallback: match against parking names / localities
  refPoint = null;
  if (refMarker) { map.removeLayer(refMarker); refMarker = null; }
  textQuery = q;
  render(true);
}

function useMyLocation() {
  const msg = document.getElementById("status-msg");
  if (!navigator.geolocation) {
    msg.textContent = "Your browser does not support location.";
    return;
  }
  msg.textContent = "Getting your location...";
  navigator.geolocation.getCurrentPosition(
    pos => {
      textQuery = "";
      document.getElementById("search-input").value = "";
      setRefPoint(pos.coords.latitude, pos.coords.longitude, "your location");
      render(true);
    },
    () => { msg.textContent = "Could not get your location. Please allow location access or search a destination."; },
    { enableHighAccuracy: true, timeout: 10000 }
  );
}

// ---------- Start ----------
document.addEventListener("DOMContentLoaded", () => {
  initMap();
  loadAreas();

  document.getElementById("search-btn").addEventListener("click", searchDestination);
  document.getElementById("search-input").addEventListener("keydown", e => {
    if (e.key === "Enter") searchDestination();
  });
  document.getElementById("locate-btn").addEventListener("click", useMyLocation);
  ["vehicle-filter", "avail-filter", "dist-filter"].forEach(id =>
    document.getElementById(id).addEventListener("change", () => render(false)));

  // Refresh data every minute so stale status updates automatically
  setInterval(loadAreas, 60000);
});