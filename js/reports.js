const form = document.getElementById("report-form");
const areaSelect = document.getElementById("area-select");
const typeSelect = document.getElementById("type-select");
const spacesInput = document.getElementById("spaces-input");
const descInput = document.getElementById("desc-input");
const msgBox = document.getElementById("form-msg");
const submitBtn = document.getElementById("submit-btn");

let areaCapacity = {};   // id -> total_capacity, used for validation

function showMsg(text, ok) {
  msgBox.textContent = text;
  msgBox.className = "form-msg " + (ok ? "ok" : "err");
}

// ---------- Load parking areas into the dropdown ----------
async function loadAreas() {
  const { data, error } = await db
    .from("parking_areas")
    .select("id, name, locality, total_capacity")
    .eq("verification_status", "verified")
    .order("name");

  if (error) {
    areaSelect.innerHTML = '<option value="">Could not load locations</option>';
    showMsg("Could not load parking locations. Please refresh the page.", false);
    console.error(error);
    return;
  }

  areaSelect.innerHTML = '<option value="">Select a parking location...</option>';
  data.forEach(a => {
    areaCapacity[a.id] = a.total_capacity;
    const opt = document.createElement("option");
    opt.value = a.id;
    opt.textContent = a.name;      // textContent is safe from HTML injection
    areaSelect.appendChild(opt);
  });

  // Preselect if opened from the map via ?area=ID
  const preselect = new URLSearchParams(location.search).get("area");
  if (preselect && areaCapacity[preselect] !== undefined) {
    areaSelect.value = preselect;
  }
}

// ---------- Simple spam limit (browser side) ----------
// NOTE: this is only a basic deterrent. Real rate limiting must be done on the server.
const COOLDOWN_MS = 60 * 1000;
function cooldownLeft() {
  const last = parseInt(localStorage.getItem("ps_last_report") || "0", 10);
  return Math.max(0, COOLDOWN_MS - (Date.now() - last));
}

// ---------- Submit ----------
form.addEventListener("submit", async (e) => {
  e.preventDefault();
  msgBox.className = "form-msg";

  const areaId = areaSelect.value;
  const type = typeSelect.value;
  const spacesRaw = spacesInput.value.trim();
  const description = descInput.value.trim();

  // Validation
  if (!areaId) return showMsg("Please select a parking location.", false);
  if (!type) return showMsg("Please select what you are reporting.", false);

  let spaces = null;
  if (spacesRaw !== "") {
    spaces = Number(spacesRaw);
    if (!Number.isInteger(spaces) || spaces < 0) {
      return showMsg("Free spaces must be a whole number, 0 or more.", false);
    }
    if (spaces > areaCapacity[areaId]) {
      return showMsg("Free spaces cannot be more than the total capacity (" + areaCapacity[areaId] + ").", false);
    }
  }
  if (description.length > 500) return showMsg("Description is too long (max 500 characters).", false);

  const wait = cooldownLeft();
  if (wait > 0) {
    return showMsg("Please wait " + Math.ceil(wait / 1000) + " seconds before sending another report.", false);
  }

  // Attach user id only if someone is logged in
  let userId = null;
  const { data: sess } = await db.auth.getSession();
  if (sess && sess.session) userId = sess.session.user.id;

  submitBtn.disabled = true;
  submitBtn.textContent = "Submitting...";

  const { error } = await db.from("parking_reports").insert({
    parking_area_id: areaId,
    user_id: userId,
    report_type: type,
    reported_available_spaces: spaces,
    description: description || null,
    review_status: "pending"
  });

  submitBtn.disabled = false;
  submitBtn.textContent = "Submit Report";

  if (error) {
    console.error(error);
    return showMsg("Could not submit your report. Please try again.", false);
  }

  localStorage.setItem("ps_last_report", String(Date.now()));
  form.reset();
  areaSelect.value = "";
  showMsg("Thank you! Your report was submitted and will be reviewed before it appears on the map.", true);
});

document.addEventListener("DOMContentLoaded", loadAreas);