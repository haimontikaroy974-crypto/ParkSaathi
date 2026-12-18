const FRESH_MINUTES = 15;

function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function minutesAgo(iso) {
  return iso ? (Date.now() - new Date(iso).getTime()) / 60000 : Infinity;
}
function timeAgoText(iso) {
  const m = minutesAgo(iso);
  if (m === Infinity) return "Never verified";
  if (m < 1) return "Just now";
  if (m < 60) return Math.floor(m) + " min ago";
  if (m < 1440) return Math.floor(m / 60) + " hr ago";
  return Math.floor(m / 1440) + " day(s) ago";
}

// Same rule as the map page. Unknown or old data is never shown as available.
function getStatus(a) {
  if (a.availability_status === "unavailable") return { key: "unavailable", label: "Unavailable", color: "red", fresh: true };
  if (a.availability_status === "unknown" || a.available_spaces === null) return { key: "unknown", label: "Unknown", color: "grey", fresh: false };
  if (minutesAgo(a.last_verified_at) > FRESH_MINUTES) return { key: "stale", label: "Outdated", color: "grey", fresh: false };
  if (a.availability_status === "full" || a.available_spaces === 0) return { key: "full", label: "Full", color: "red", fresh: true };
  if (a.availability_status === "limited") return { key: "limited", label: "Limited", color: "orange", fresh: true };
  return { key: "available", label: "Available", color: "green", fresh: true };
}

function vehicleText(a) {
  return (a.vehicle_types || []).map(v => v === "two-wheeler" ? "Two-wheeler" : "Car").join(", ") || "Not specified";
}

async function loadHome() {
  const box = document.getElementById("highlights");
  const { data, error } = await db.from("parking_areas").select("*").eq("verification_status", "verified");

  if (error) {
    console.error(error);
    box.innerHTML = '<p class="hint">Could not load parking data. Please check your connection and refresh.</p>';
    document.getElementById("st-areas").textContent = "-";
    return;
  }
  const areas = data || [];

  // Stats from stored records
  const withStatus = areas.map(a => ({ a, s: getStatus(a) }));
  const free = withStatus
    .filter(x => x.s.fresh && ["available", "limited"].includes(x.s.key))
    .reduce((sum, x) => sum + x.a.available_spaces, 0);
  const localities = new Set(areas.map(a => a.locality).filter(Boolean));
  document.getElementById("st-areas").textContent = areas.length;
  document.getElementById("st-free").textContent = free;
  document.getElementById("st-loc").textContent = localities.size;

  if (!areas.length) {
    box.innerHTML = '<p class="hint">No verified parking areas yet. Check back soon.</p>';
    return;
  }

  // Show up to 3: fresh available first, then limited, full, then the rest
  const rank = { available: 0, limited: 1, full: 2, unavailable: 3, stale: 4, unknown: 5 };
  withStatus.sort((p, q) => rank[p.s.key] - rank[q.s.key]);

  box.innerHTML = withStatus.slice(0, 3).map(({ a, s }) => {
    const spaces = (s.key === "stale" || s.key === "unknown")
      ? "Spaces not reliably known"
      : a.available_spaces + " of " + a.total_capacity + " free";
    return `
      <article class="card">
        <h3>${esc(a.name)}</h3>
        <p><span class="badge ${s.color}">${s.label}</span> ${esc(spaces)}</p>
        <p><strong>Vehicles:</strong> ${esc(vehicleText(a))}</p>
        <p><strong>Restrictions:</strong> ${esc(a.parking_restrictions || "None listed")}</p>
        <p><strong>Updated:</strong> ${esc(timeAgoText(a.last_verified_at))}</p>
      </article>`;
  }).join("");
}

document.addEventListener("DOMContentLoaded", () => {
  document.getElementById("yr").textContent = new Date().getFullYear();

  document.getElementById("hero-form").addEventListener("submit", e => {
    e.preventDefault();
    const q = document.getElementById("hero-input").value.trim();
    location.href = "find-parking.html" + (q ? "?q=" + encodeURIComponent(q) : "");
  });

  loadHome();
});