const settingsForm = document.getElementById("settings-form");
const tierRows = document.getElementById("tier-rows");
const addTierButton = document.getElementById("add-tier-button");
const r1RestPointsInput = document.getElementById("r1-rest-points");
const pushupPointsInput = document.getElementById("pushup-points");
const crunchPointsInput = document.getElementById("crunch-points");
const maxQuotaInput = document.getElementById("max-quota");
const chestStartInput = document.getElementById("chest-start");
const chestEndInput = document.getElementById("chest-end");
const registrationOpenInput = document.getElementById("registration-open");
const settingsMessage = document.getElementById("settings-message");
const saveSettingsButton = document.getElementById("save-settings-button");
const finalizeButton = document.getElementById("finalize-button");
const finalizeState = document.getElementById("finalize-state");
const eventMessage = document.getElementById("event-message");

const addAdminForm = document.getElementById("add-admin-form");
const newAdminEmail = document.getElementById("new-admin-email");
const newAdminPassword = document.getElementById("new-admin-password");
const newAdminRole = document.getElementById("new-admin-role");
const addAdminButton = document.getElementById("add-admin-button");
const adminsMessage = document.getElementById("admins-message");
const adminsBody = document.getElementById("admins-body");

const backupCsvButton = document.getElementById("backup-csv-button");
const openResetDialogBtn = document.getElementById("open-reset-dialog");
const resetMessage = document.getElementById("reset-message");
const resetDialog = document.getElementById("reset-dialog");
const resetConfirmForm = document.getElementById("reset-confirm-form");
const resetDialogSummary = document.getElementById("reset-dialog-summary");
const resetDialogError = document.getElementById("reset-dialog-error");
const resetConfirmInput = document.getElementById("reset-confirm-input");
const confirmResetButton = document.getElementById("confirm-reset-button");

let currentAdminId = null;

function apiUrl(path) {
  return `${window.AdminSession.getApiBaseUrl()}${path}`;
}

function showStatus(element, text, type = "success") {
  element.textContent = text;
  element.className = `status-message ${type === "error" ? "is-error" : "is-success"}`;
  element.hidden = false;
}

function clearStatus(element) {
  element.textContent = "";
  element.className = "status-message";
  element.hidden = true;
}

function createTierRow(tier = {}) {
  const row = document.createElement("div");
  row.className = "tier-row";
  for (const [key, label, value] of [
    ["from_rank", "From Rank", tier.from_rank ?? ""],
    ["to_rank", "To Rank", tier.to_rank ?? ""],
    ["points", "Points", tier.points ?? ""],
  ]) {
    const field = document.createElement("label");
    field.className = "form-field";
    const caption = document.createElement("span");
    caption.textContent = label;
    const input = document.createElement("input");
    input.type = "number";
    input.min = key === "points" ? "0" : "1";
    input.step = key === "points" ? "any" : "1";
    input.dataset.tierField = key;
    input.value = String(value);
    input.required = true;
    field.append(caption, input);
    row.append(field);
  }
  const remove = document.createElement("button");
  remove.type = "button";
  remove.className = "button button-danger-outline";
  remove.textContent = "Delete";
  remove.addEventListener("click", () => row.remove());
  row.append(remove);
  tierRows.append(row);
}

function readTiers() {
  return Array.from(tierRows.querySelectorAll(".tier-row"), (row) => ({
    from_rank: Number(row.querySelector('[data-tier-field="from_rank"]').value),
    to_rank: Number(row.querySelector('[data-tier-field="to_rank"]').value),
    points: Number(row.querySelector('[data-tier-field="points"]').value),
  }));
}

function setFinalizeState(finalized) {
  finalizeButton.textContent = finalized ? "Unlock results" : "Finalize results";
  finalizeButton.className = finalized
    ? "button button-primary"
    : "button button-danger-outline";
  finalizeState.textContent = finalized
    ? "Results are finalized; score entry is locked."
    : "Scores can currently be edited.";
  finalizeButton.dataset.finalized = String(finalized);
}

async function readResponse(response) {
  if (response.status === 401) {
    window.AdminSession.handleUnauthorized();
    throw new Error("Session expired. Redirecting to login...");
  }
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const detail = Array.isArray(data.detail)
      ? data.detail.map((issue) => issue.msg).join("; ")
      : data.detail;
    throw new Error(detail || `Request failed (${response.status}).`);
  }
  return data;
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

async function loadSettings() {
  clearStatus(settingsMessage);
  try {
    const data = await readResponse(
      await fetch(apiUrl("/api/settings"), {
        headers: window.AdminSession.authHeaders(),
      }),
    );
    tierRows.replaceChildren();
    for (const tier of data.r1_tiers ?? []) createTierRow(tier);
    r1RestPointsInput.value = String(data.r1_rest_points ?? 0);
    pushupPointsInput.value = String(data.pushup_points ?? 1);
    crunchPointsInput.value = String(data.crunch_points ?? 1);
    maxQuotaInput.value = String(data.max_selection_quota ?? 50);
    chestStartInput.value = String(data.chest_start_number ?? 1);
    chestEndInput.value = String(data.chest_end_number ?? 100);
    registrationOpenInput.checked = Boolean(data.registration_open);
    setFinalizeState(Boolean(data.results_finalized));
  } catch (error) {
    showStatus(
      settingsMessage,
      error instanceof Error ? error.message : "Could not load settings.",
      "error",
    );
  }
}

async function saveSettings(event) {
  event.preventDefault();
  clearStatus(settingsMessage);
  saveSettingsButton.disabled = true;
  saveSettingsButton.textContent = "Saving...";

  const payload = {
    r1_tiers: readTiers(),
    r1_rest_points: Number(r1RestPointsInput.value),
    pushup_points: Number(pushupPointsInput.value),
    crunch_points: Number(crunchPointsInput.value),
    max_selection_quota: Number(maxQuotaInput.value),
    chest_start_number: Number(chestStartInput.value),
    chest_end_number: Number(chestEndInput.value),
    registration_open: registrationOpenInput.checked,
  };

  try {
    const updated = await readResponse(
      await fetch(apiUrl("/api/settings"), {
        method: "PUT",
        headers: window.AdminSession.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
      }),
    );
    const count = Number(updated.recalculated_students ?? 0);
    const chestCount = Number(updated.chest_reassigned_count ?? 0);
    const overflowCount = Number(updated.chest_overflow_count ?? 0);
    const chestMessage = chestCount
      ? ` Chest numbers reassigned for ${chestCount} participant${chestCount === 1 ? "" : "s"} (${overflowCount} assigned "000").`
      : "";
    showStatus(
      settingsMessage,
      `Settings saved. Recalculated all scores for ${count} participant${count === 1 ? "" : "s"}.${chestMessage}`,
      "success",
    );
    setFinalizeState(Boolean(updated.results_finalized));
  } catch (error) {
    showStatus(
      settingsMessage,
      error instanceof Error ? error.message : "Could not save settings.",
      "error",
    );
  } finally {
    saveSettingsButton.disabled = false;
    saveSettingsButton.textContent = "Save Settings";
  }
}

async function toggleFinalized() {
  clearStatus(eventMessage);
  const finalized = finalizeButton.dataset.finalized === "true";
  if (finalized && !window.confirm("Unlock results and allow score edits again?")) return;
  finalizeButton.disabled = true;
  try {
    const result = await readResponse(
      await fetch(apiUrl("/api/settings/toggle-finalize"), {
        method: "POST",
        headers: window.AdminSession.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ finalized: !finalized }),
      }),
    );
    setFinalizeState(Boolean(result.results_finalized));
    showStatus(eventMessage, result.results_finalized ? "Results finalized. Score editing is locked." : "Results unlocked.", "success");
  } catch (error) {
    showStatus(eventMessage, error instanceof Error ? error.message : "Could not update result status.", "error");
  } finally {
    finalizeButton.disabled = false;
  }
}

function renderAdmins(admins) {
  adminsBody.replaceChildren();

  if (!admins.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.className = "empty-state";
    cell.colSpan = 5;
    cell.textContent = "No administrator accounts found.";
    row.append(cell);
    adminsBody.append(row);
    return;
  }

  for (const admin of admins) {
    const row = document.createElement("tr");

    const emailCell = document.createElement("td");
    emailCell.textContent = admin.email;

    const roleCell = document.createElement("td");
    roleCell.textContent = admin.role;

    const statusCell = document.createElement("td");
    const badge = document.createElement("span");
    const statusClass =
      admin.status === "approved"
        ? "status-approved"
        : admin.status === "disabled"
          ? "status-disabled"
          : "status-pending";
    badge.className = `status-pill ${statusClass}`;
    badge.textContent = admin.status;
    statusCell.append(badge);

    const createdCell = document.createElement("td");
    createdCell.textContent = formatDate(admin.created_at);

    const actionsCell = document.createElement("td");
    actionsCell.className = "actions-column";
    if (currentAdminId !== null && Number(admin.id) === Number(currentAdminId)) {
      const selfTag = document.createElement("span");
      selfTag.className = "self-label";
      selfTag.textContent = "Current user";
      actionsCell.append(selfTag);
    } else {
      const button = document.createElement("button");
      button.type = "button";
      const isApproved = admin.status === "approved";
      button.className = isApproved
        ? "button button-danger-outline button-sm"
        : "button button-primary button-sm";
      button.textContent = isApproved ? "Disable" : "Approve";
      button.addEventListener("click", () =>
        changeAdminStatus(admin, isApproved ? "disabled" : "approved", button),
      );
      actionsCell.append(button);
    }

    row.append(emailCell, roleCell, statusCell, createdCell, actionsCell);
    adminsBody.append(row);
  }
}

async function loadAdminsAndMe() {
  try {
    const [meRes, adminsRes] = await Promise.all([
      fetch(apiUrl("/api/auth/me"), { headers: window.AdminSession.authHeaders() }),
      fetch(apiUrl("/api/admins"), { headers: window.AdminSession.authHeaders() }),
    ]);
    const me = await readResponse(meRes);
    const admins = await readResponse(adminsRes);
    currentAdminId = me.id;
    renderAdmins(Array.isArray(admins) ? admins : []);
  } catch (error) {
    adminsBody.replaceChildren();
    showStatus(
      adminsMessage,
      error instanceof Error ? error.message : "Could not load administrators.",
      "error",
    );
  }
}

async function addAdmin(event) {
  event.preventDefault();
  clearStatus(adminsMessage);
  addAdminButton.disabled = true;
  addAdminButton.textContent = "Adding...";

  const payload = {
    email: newAdminEmail.value.trim(),
    password: newAdminPassword.value,
    role: newAdminRole.value,
    status: "approved",
  };

  try {
    const created = await readResponse(
      await fetch(apiUrl("/api/admins"), {
        method: "POST",
        headers: window.AdminSession.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
      }),
    );
    addAdminForm.reset();
    showStatus(adminsMessage, `Added approved admin account: ${created.email}.`, "success");
    await loadAdminsAndMe();
  } catch (error) {
    showStatus(
      adminsMessage,
      error instanceof Error ? error.message : "Could not add admin account.",
      "error",
    );
  } finally {
    addAdminButton.disabled = false;
    addAdminButton.textContent = "+ Add Admin";
  }
}

async function changeAdminStatus(admin, nextStatus, button) {
  clearStatus(adminsMessage);
  button.disabled = true;
  try {
    await readResponse(
      await fetch(apiUrl(`/api/admins/${encodeURIComponent(admin.id)}/status`), {
        method: "PUT",
        headers: window.AdminSession.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ status: nextStatus }),
      }),
    );
    showStatus(
      adminsMessage,
      `${admin.email} is now ${nextStatus}.`,
      "success",
    );
    await loadAdminsAndMe();
  } catch (error) {
    button.disabled = false;
    showStatus(
      adminsMessage,
      error instanceof Error ? error.message : "Could not update admin status.",
      "error",
    );
  }
}

async function downloadBackupCsv() {
  clearStatus(resetMessage);
  backupCsvButton.disabled = true;
  backupCsvButton.textContent = "Downloading...";
  try {
    const response = await fetch(apiUrl("/api/results/export?scope=results"), {
      headers: window.AdminSession.authHeaders(),
    });
    if (response.status === 401) {
      window.AdminSession.handleUnauthorized();
      return;
    }
    if (!response.ok) {
      const data = await response.json().catch(() => ({}));
      throw new Error(data.detail || `Backup export failed (${response.status}).`);
    }
    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "manit_gym_backup_results.csv";
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showStatus(resetMessage, "Backup CSV downloaded successfully.", "success");
  } catch (error) {
    showStatus(
      resetMessage,
      error instanceof Error ? error.message : "Could not download backup CSV.",
      "error",
    );
  } finally {
    backupCsvButton.disabled = false;
    backupCsvButton.textContent = "Download Backup CSV first";
  }
}

function openResetDialog() {
  clearStatus(resetMessage);
  resetDialogError.hidden = true;
  resetConfirmInput.value = "";
  confirmResetButton.disabled = true;

  resetDialog.showModal();
  resetConfirmInput.focus();
}

async function submitBatchReset(event) {
  event.preventDefault();
  resetDialogError.hidden = true;

  if (resetConfirmInput.value !== "RESET") {
    resetDialogError.textContent = "Please type RESET exactly to confirm.";
    resetDialogError.hidden = false;
    return;
  }

  confirmResetButton.disabled = true;
  confirmResetButton.textContent = "Starting...";

  try {
    const result = await readResponse(
      await fetch(apiUrl("/api/settings/start-new-round"), {
        method: "POST",
        headers: window.AdminSession.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ confirm: "RESET" }),
      }),
    );
    resetDialog.close();
    const rows = Number(result.affected_rows ?? 0);
    showStatus(resetMessage, `New round started. Removed ${rows} participant record${rows === 1 ? "" : "s"}; scoring settings and admins were kept.`, "success");
    registrationOpenInput.checked = true;
    setFinalizeState(false);
  } catch (error) {
    resetDialogError.textContent =
      error instanceof Error ? error.message : "Could not start a new round.";
    resetDialogError.hidden = false;
    confirmResetButton.disabled = resetConfirmInput.value !== "RESET";
  } finally {
    confirmResetButton.textContent = "Start new round";
  }
}

if (window.AdminSession.requireToken()) {
  window.AdminSession.bindSignOutButton("#sign-out-button");

  addTierButton.addEventListener("click", () => createTierRow());
  settingsForm.addEventListener("submit", saveSettings);
  registrationOpenInput.addEventListener("change", () => {
    if (settingsForm.reportValidity()) saveSettings({ preventDefault() {} });
    else registrationOpenInput.checked = !registrationOpenInput.checked;
  });
  finalizeButton.addEventListener("click", toggleFinalized);
  addAdminForm.addEventListener("submit", addAdmin);
  backupCsvButton.addEventListener("click", downloadBackupCsv);
  openResetDialogBtn.addEventListener("click", openResetDialog);
  document.getElementById("close-reset-dialog").addEventListener("click", () => resetDialog.close());
  document.getElementById("cancel-reset-dialog").addEventListener("click", () => resetDialog.close());
  resetConfirmInput.addEventListener("input", () => {
    confirmResetButton.disabled = resetConfirmInput.value !== "RESET";
  });
  resetConfirmForm.addEventListener("submit", submitBatchReset);

  loadSettings();
  loadAdminsAndMe();
}
