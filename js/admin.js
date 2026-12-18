// ===== ParkSaathi admin (login page + dashboard page) =====
const FRESH_MIN = 15;
const STAFF_ROLES = ["admin", "verifier"];
const TYPE_LABEL = {
  available: "Parking available",
  partially_occupied: "Partially occupied",
  full: "Parking full",
  blocked: "Area blocked",
  incorrect_info: "Incorrect information",
  restriction_problem: "Restriction / access problem"
};

let me = null;            // logged-in staff profile
let areas = [];
let reports = [];
let editingId = null;
let toastTimer;

const $ = id => document.getElementById(id);

// ---------- Helpers ----------
function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => (
    { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function minutesAgo(iso) {
  return iso ? (Date.now() - new Date(iso).getTime()) / 60000 : Infinity;
}
function timeAgoText(iso) {
  const m = minutesAgo(iso);
  if (m === Infinity) return "Never";
  if (m < 1) return "Just now";
  if (m < 60) return Math.floor(m) + " min ago";
  if (m < 1440) return Math.floor(m / 60) + " hr ago";
  return Math.floor(m / 1440) + " day(s) ago";
}
function nowIso() { return new Date().toISOString(); }

// Same status rule used everywhere: 0 = full, up to 25% of capacity = limited
function deriveStatus(spaces, cap) {
  if (spaces === 0) return "full";
  if (spaces <= Math.ceil(cap * 0.25)) return "limited";
  return "available";
}

function toast(text, ok = true) {
  const t = $("toast");
  t.textContent = text;
  t.className = "toast " + (ok ? "ok" : "err");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.className = "toast"; }, 7000);
}

async function getProfile(id) {
  const { data, error } = await db.from("profiles").select("id, full_name, role").eq("id", id).single();
  return error ? null : data;
}

// =====================================================
// LOGIN PAGE
// =====================================================
async function initLogin() {
  const form = $("login-form");
  const msg = $("login-msg");
  const btn = $("login-btn");

  // Already logged in as staff? Go straight to the dashboard.
  const { data: s } = await db.auth.getSession();
  if (s.session) {
    const p = await getProfile(s.session.user.id);
    if (p && STAFF_ROLES.includes(p.role)) { location.href = "admin-dashboard.html"; return; }
  }

  form.addEventListener("submit", async e => {
    e.preventDefault();
    msg.className = "form-msg";
    btn.disabled = true;
    btn.textContent = "Logging in...";

    const { data, error } = await db.auth.signInWithPassword({
      email: $("email").value.trim(),
      password: $("password").value
    });

    if (error) {
      msg.textContent = "Invalid email or password.";
      msg.className = "form-msg err";
    } else {
      const p = await getProfile(data.user.id);
      if (!p || !STAFF_ROLES.includes(p.role)) {
        await db.auth.signOut();
        msg.textContent = "This account is not authorized for the admin area.";
        msg.className = "form-msg err";
      } else {
        location.href = "admin-dashboard.html";
        return;
      }
    }
    btn.disabled = false;
    btn.textContent = "Log in";
  });
}

// =====================================================
// DASHBOARD PAGE
// =====================================================
async function initDashboard() {
  const { data: s } = await db.auth.getSession();
  if (!s.session) { location.href = "admin-login.html"; return; }

  const profile = await getProfile(s.session.user.id);
  if (!profile || !STAFF_ROLES.includes(profile.role)) {
    await db.auth.signOut();
    location.href = "admin-login.html";
    return;
  }
  me = profile;
  $("who").textContent = (profile.full_name || s.session.user.email) + " (" + profile.role + ")";
  if (profile.role !== "admin") $("add-area-btn").hidden = true;   // only admins can add (enforced by database too)

  $("logout-btn").addEventListener("click", async () => {
    await db.auth.signOut();
    location.href = "admin-login.html";
  });
  $("add-area-btn").addEventListener("click", () => openForm(null));
  $("cancel-area-btn").addEventListener("click", closeForm);
  $("area-form").addEventListener("submit", saveArea);
  $("reports-body").addEventListener("click", onReportClick);
  $("areas-body").addEventListener("click", onAreaClick);

  $("dash").hidden = false;
  await refreshAll();
}

async function refreshAll() {
  const [a, r] = await Promise.all([
    db.from("parking_areas").select("*").order("name"),
    db.from("parking_reports")
      .select("*, parking_areas(name, total_capacity)")
      .in("review_status", ["pending", "flagged"])
      .order("created_at", { ascending: false })
  ]);
  if (a.error || r.error) {
    console.error(a.error || r.error);
    toast("Could not load data. Please refresh the page.", false);
    return;
  }
  areas = a.data || [];
  reports = r.data || [];
  renderStats();
  renderReports();
  renderAreas();
}

// ---------- Stats (calculated from stored records) ----------
function renderStats() {
  const verified = areas.filter(a => a.verification_status === "verified");
  const isFresh = a => a.available_spaces !== null &&
    a.availability_status !== "unavailable" && minutesAgo(a.last_verified_at) <= FRESH_MIN;
  const freeSpaces = verified.filter(isFresh).reduce((sum, a) => sum + a.available_spaces, 0);
  const full = verified.filter(a => isFresh(a) && (a.availability_status === "full" || a.available_spaces === 0)).length;
  const recent = areas.filter(a => minutesAgo(a.last_verified_at) <= 60).length;

  const cards = [
    ["Total parking areas", areas.length],
    ["Verified areas", verified.length],
    ["Free spaces (updated in last 15 min)", freeSpaces],
    ["Full locations (recent)", full],
    ["Reports to review", reports.length],
    ["Locations updated in last hour", recent]
  ];
  $("stats").innerHTML = cards.map(c =>
    `<div class="stat"><div class="num">${c[1]}</div><div class="lbl">${c[0]}</div></div>`).join("");
}

// ---------- Reports ----------
function renderReports() {
  // Detect conflicting reports: same location, different report types
  const typesByArea = {};
  reports.forEach(r => { (typesByArea[r.parking_area_id] ||= new Set()).add(r.report_type); });

  $("no-reports").textContent = reports.length ? "" : "No reports waiting for review.";
  $("reports-body").innerHTML = reports.map(r => {
    const needsSpaces = ["available", "partially_occupied"].includes(r.report_type);
    const conflict = typesByArea[r.parking_area_id].size > 1;
    const spacesCell = needsSpaces
      ? `<input type="number" min="0" step="1" class="spaces-in" aria-label="Confirmed free spaces"
           value="${r.reported_available_spaces ?? ""}">`
      : (r.report_type === "full" ? "0 (full)" : "-");
    return `
      <tr data-id="${esc(r.id)}">
        <td>${esc(r.parking_areas?.name)}</td>
        <td>${esc(TYPE_LABEL[r.report_type])}
            ${conflict ? '<span class="tag">Conflicting reports</span>' : ""}
            ${r.review_status === "flagged" ? '<span class="tag">Flagged</span>' : ""}</td>
        <td>${spacesCell}</td>
        <td>${esc(timeAgoText(r.created_at))}</td>
        <td>${esc(r.description || "")}</td>
        <td>
          <button class="sm" data-act="approve">Approve</button>
          <button class="sm warn" data-act="flag">Flag</button>
          <button class="sm danger" data-act="reject">Reject</button>
        </td>
      </tr>`;
  }).join("");
}

async function onReportClick(e) {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const row = btn.closest("tr");
  const r = reports.find(x => x.id === row.dataset.id);
  if (!r) return;

  const buttons = row.querySelectorAll("button");
  buttons.forEach(b => { b.disabled = true; });

  let ok;
  if (btn.dataset.act === "approve") ok = await approveReport(r, row);
  else ok = await setReportStatus(r, btn.dataset.act === "reject" ? "rejected" : "flagged");

  if (!ok) buttons.forEach(b => { b.disabled = false; });
}

async function setReportStatus(r, status) {
  const { error } = await db.from("parking_reports")
    .update({ review_status: status, reviewed_at: nowIso(), reviewed_by: me.id })
    .eq("id", r.id);
  if (error) { console.error(error); toast("Could not update the report: " + error.message, false); return false; }
  toast("Report marked as " + status + ".");
  await refreshAll();
  return true;
}

async function approveReport(r, row) {
  const cap = r.parking_areas.total_capacity;
  let patch = null;
  let spaces = null;

  if (r.report_type === "available" || r.report_type === "partially_occupied") {
    const raw = row.querySelector(".spaces-in").value.trim();
    if (raw === "") { toast("Enter the confirmed number of free spaces before approving.", false); return false; }
    spaces = Number(raw);
    if (!Number.isInteger(spaces) || spaces < 0 || spaces > cap) {
      toast("Free spaces must be a whole number between 0 and " + cap + ".", false);
      return false;
    }
    patch = { available_spaces: spaces, availability_status: deriveStatus(spaces, cap) };
  } else if (r.report_type === "full") {
    spaces = 0;
    patch = { available_spaces: 0, availability_status: "full" };
  } else if (r.report_type === "blocked") {
    patch = { availability_status: "unavailable" };
  }
  // incorrect_info / restriction_problem: no automatic change. Edit the area manually.

  if (patch) {
    patch.last_verified_at = nowIso();
    const { error } = await db.from("parking_areas").update(patch).eq("id", r.parking_area_id);
    if (error) { console.error(error); toast("Could not update the parking area: " + error.message, false); return false; }
    await addHistory(
      r.parking_area_id,
      patch.availability_status === "unavailable" ? "needs_update" : "verified",
      null, spaces, "Approved community report: " + TYPE_LABEL[r.report_type]
    );
  }
  return setReportStatus(r, "approved");
}

// ---------- Parking areas ----------
function areaAvailText(a) {
  if (a.verification_status !== "verified") return "Hidden from public";
  if (a.availability_status === "unavailable") return "Unavailable";
  if (a.available_spaces === null || a.availability_status === "unknown") return "Unknown";
  const counts = a.available_spaces + " / " + a.total_capacity;
  if (minutesAgo(a.last_verified_at) > FRESH_MIN) return "Outdated (last: " + counts + ")";
  const name = { available: "Available", limited: "Limited", full: "Full" }[a.availability_status] || a.availability_status;
  return name + " " + counts;
}

function renderAreas() {
  $("areas-body").innerHTML = areas.map(a => {
    const vcolor = { verified: "green", pending: "orange", rejected: "red" }[a.verification_status];
    return `
      <tr data-id="${esc(a.id)}">
        <td><strong>${esc(a.name)}</strong><br><span class="hint">${esc(a.locality || "")}</span></td>
        <td><span class="badge ${vcolor}">${esc(a.verification_status)}</span></td>
        <td>${esc(areaAvailText(a))}</td>
        <td>${esc(timeAgoText(a.last_verified_at))}</td>
        <td>
          <button class="sm secondary" data-act="edit">Edit</button>
          ${a.verification_status !== "verified" ? '<button class="sm" data-act="verify">Verify</button>' : ""}
          ${a.verification_status !== "rejected" ? '<button class="sm danger" data-act="reject">Reject</button>' : ""}
          ${a.verification_status === "verified"
            ? `<button class="sm warn" data-act="toggle">${a.availability_status === "unavailable" ? "Restore" : "Mark unavailable"}</button>` : ""}
          <button class="sm secondary" data-act="history">History</button>
        </td>
      </tr>`;
  }).join("");
}

async function addHistory(areaId, result, capacity, spaces, notes) {
  const { error } = await db.from("parking_verifications").insert({
    parking_area_id: areaId,
    verifier_id: me.id,
    verification_result: result,
    verified_capacity: capacity,
    verified_available_spaces: spaces,
    notes
  });
  if (error) { console.error(error); toast("Saved, but could not write the history record.", false); }
}

async function onAreaClick(e) {
  const btn = e.target.closest("button[data-act]");
  if (!btn) return;
  const a = areas.find(x => x.id === btn.closest("tr").dataset.id);
  if (!a) return;

  switch (btn.dataset.act) {
    case "edit": return openForm(a);
    case "history": return showHistory(a);
    case "verify":
      if (!confirm('Confirm that "' + a.name + '" is legally suitable for parking and has been physically checked?')) return;
      return setVerification(a, "verified");
    case "reject": return setVerification(a, "rejected");
    case "toggle": return toggleUnavailable(a);
  }
}

async function setVerification(a, result) {
  const { error } = await db.from("parking_areas").update({ verification_status: result }).eq("id", a.id);
  if (error) { console.error(error); toast("Could not update: " + error.message, false); return; }
  await addHistory(a.id, result, a.total_capacity, null,
    result === "verified" ? "Location verified as legal and accessible" : "Location rejected");
  toast("Location " + result + ".");
  await refreshAll();
}

async function toggleUnavailable(a) {
  const restoring = a.availability_status === "unavailable";
  // Restoring does NOT claim availability. It goes back to "unknown" until someone confirms.
  const patch = restoring
    ? { availability_status: "unknown", available_spaces: null }
    : { availability_status: "unavailable", last_verified_at: nowIso() };
  const { error } = await db.from("parking_areas").update(patch).eq("id", a.id);
  if (error) { console.error(error); toast("Could not update: " + error.message, false); return; }
  await addHistory(a.id, "needs_update", null, null,
    restoring ? "Restored. Availability unknown until updated" : "Marked temporarily unavailable");
  toast(restoring ? "Restored. Availability is now unknown until updated." : "Marked temporarily unavailable.");
  await refreshAll();
}

// ---------- Add / edit form ----------
function openForm(a) {
  editingId = a ? a.id : null;
  $("form-title").textContent = a ? "Edit parking location" : "Add parking location";
  $("f-name").value = a?.name || "";
  $("f-locality").value = a?.locality || "";
  $("f-address").value = a?.address || "";
  $("f-cap").value = a?.total_capacity ?? "";
  $("f-lat").value = a?.latitude ?? "";
  $("f-lng").value = a?.longitude ?? "";
  $("f-spaces").value = a?.available_spaces ?? "";
  $("v-car").checked = a ? (a.vehicle_types || []).includes("car") : true;
  $("v-two").checked = a ? (a.vehicle_types || []).includes("two-wheeler") : true;
  $("f-restrict").value = a?.parking_restrictions || "";
  $("f-desc").value = a?.description || "";
  $("area-form-section").hidden = false;
  $("area-form-section").scrollIntoView({ behavior: "smooth" });
}
function closeForm() {
  $("area-form-section").hidden = true;
  editingId = null;
}

async function saveArea(e) {
  e.preventDefault();
  const name = $("f-name").value.trim();
  const lat = parseFloat($("f-lat").value);
  const lng = parseFloat($("f-lng").value);
  const cap = Number($("f-cap").value);
  const spacesRaw = $("f-spaces").value.trim();
  const vehicles = [];
  if ($("v-car").checked) vehicles.push("car");
  if ($("v-two").checked) vehicles.push("two-wheeler");

  if (!name) return toast("Name is required.", false);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return toast("Enter valid latitude and longitude.", false);
  if (lat < 20.9 || lat > 21.4 || lng < 78.8 || lng > 79.4)
    return toast("These coordinates are outside Nagpur. Check that latitude and longitude are not swapped.", false);
  if ($("f-cap").value.trim() === "" || !Number.isInteger(cap) || cap < 0)
    return toast("Capacity must be a whole number, 0 or more.", false);
  if (!vehicles.length) return toast("Select at least one vehicle type.", false);

  let spaces = null;
  if (spacesRaw !== "") {
    spaces = Number(spacesRaw);
    if (!Number.isInteger(spaces) || spaces < 0 || spaces > cap)
      return toast("Free spaces must be between 0 and the total capacity (" + cap + ").", false);
  }

  const row = {
    name,
    locality: $("f-locality").value.trim() || null,
    address: $("f-address").value.trim() || null,
    description: $("f-desc").value.trim() || null,
    latitude: lat,
    longitude: lng,
    total_capacity: cap,
    vehicle_types: vehicles,
    parking_restrictions: $("f-restrict").value.trim() || null
  };

  // Only touch availability when the number was changed (or entered for a new area)
  const old = editingId ? areas.find(x => x.id === editingId) : null;
  const spacesChanged = old ? spaces !== old.available_spaces : spaces !== null;
  if (spacesChanged) {
    row.available_spaces = spaces;
    if (spaces === null) {
      row.availability_status = "unknown";
    } else {
      row.availability_status = deriveStatus(spaces, cap);
      row.last_verified_at = nowIso();
    }
  }

  $("save-area-btn").disabled = true;
  let error, areaId = editingId;
  if (editingId) {
    ({ error } = await db.from("parking_areas").update(row).eq("id", editingId));
  } else {
    const res = await db.from("parking_areas").insert(row).select("id").single();
    error = res.error;
    if (res.data) areaId = res.data.id;
  }
  $("save-area-btn").disabled = false;

  if (error) { console.error(error); return toast("Could not save: " + error.message, false); }
  if (spacesChanged && spaces !== null) {
    await addHistory(areaId, "verified", null, spaces, "Availability updated by " + me.role);
  }
  toast("Parking location saved.");
  closeForm();
  await refreshAll();
}

// ---------- History ----------
async function showHistory(a) {
  const { data, error } = await db.from("parking_verifications")
    .select("*").eq("parking_area_id", a.id)
    .order("created_at", { ascending: false }).limit(20);
  if (error) { console.error(error); return toast("Could not load history.", false); }

  $("history-title").textContent = "History: " + a.name;
  $("history-body").innerHTML = data.length
    ? data.map(h => `
        <tr>
          <td>${esc(new Date(h.created_at).toLocaleString())}</td>
          <td>${esc(h.verification_result)}</td>
          <td>${h.verified_available_spaces ?? "-"}</td>
          <td>${esc(h.notes || "")}</td>
          <td>${esc(h.verifier_id.slice(0, 8))}</td>
        </tr>`).join("")
    : '<tr><td colspan="5">No history yet.</td></tr>';
  $("history-section").hidden = false;
  $("history-section").scrollIntoView({ behavior: "smooth" });
}

// ---------- Start ----------
document.addEventListener("DOMContentLoaded", () => {
  if ($("login-form")) initLogin();
  if ($("dash")) initDashboard();
});