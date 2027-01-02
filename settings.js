const settingsForm = document.getElementById("settings-form");
const r1WeightInput = document.getElementById("round1-weight");
const r2WeightInput = document.getElementById("round2-weight");
const maxQuotaInput = document.getElementById("max-quota");
const chestStartInput = document.getElementById("chest-start");
const registrationOpenInput = document.getElementById("registration-open");
const weightWarning = document.getElementById("weight-warning");
const settingsMessage = document.getElementById("settings-message");
const saveSettingsButton = document.getElementById("save-settings-button");

const addAdminForm = document.getElementById("add-admin-form");
const newAdminEmail = document.getElementById("new-admin-email");
const newAdminPassword = document.getElementById("new-admin-password");
const newAdminRole = document.getElementById("new-admin-role");
const addAdminButton = document.getElementById("add-admin-button");
const adminsMessage = document.getElementById("admins-message");
const adminsBody = document.getElementById("admins-body");

const backupCsvButton = document.getElementById("backup-csv-button");
const resetModeSelect = document.getElementById("reset-mode");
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

function updateWeightSumWarning() {
  const w1 = Number(r1WeightInput.value);
  const w2 = Number(r2WeightInput.value);
  if (!Number.isFinite(w1) || !Number.isFinite(w2)) {
    weightWarning.hidden = true;
    return;
  }
  const sum = Math.round((w1 + w2) * 10000) / 10000;
  if (Math.abs(sum - 1.0) > 1e-6) {
    weightWarning.textContent = `Warning: Round 1 + Round 2 weights currently sum to ${sum} instead of 1.0.`;
    weightWarning.hidden = false;
  } else {
    weightWarning.hidden = true;
  }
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
    r1WeightInput.value = String(data.round1_weight ?? 0.4);
    r2WeightInput.value = String(data.round2_weight ?? 0.6);
    maxQuotaInput.value = String(data.max_selection_quota ?? 50);
    chestStartInput.value = String(data.chest_start_number ?? 1);
    registrationOpenInput.checked = Boolean(data.registration_open);
    updateWeightSumWarning();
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
    round1_weight: Number(r1WeightInput.value),
    round2_weight: Number(r2WeightInput.value),
    max_selection_quota: Number(maxQuotaInput.value),
    chest_start_number: Number(chestStartInput.value),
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
    updateWeightSumWarning();
    const count = Number(updated.recalculated_students ?? 0);
    let msg = `Settings saved. Recalculated total scores for ${count} participant${count === 1 ? "" : "s"}.`;
    if (updated.warning) {
      msg += ` (${updated.warning})`;
    }
    showStatus(settingsMessage, msg, "success");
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

  const mode = resetModeSelect.value;
  if (mode === "full_wipe") {
    resetDialogSummary.textContent =
      "This will permanently DELETE ALL student rows from the database. Admin accounts and settings will remain intact.";
  } else {
    resetDialogSummary.textContent =
      "This will clear all chest numbers and reset Round 1, Round 2, and Total scores to 0. Registered students, admins, and settings will remain intact.";
  }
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
  confirmResetButton.textContent = "Resetting...";

  const mode = resetModeSelect.value;
  try {
    const result = await readResponse(
      await fetch(apiUrl("/api/settings/reset-batch"), {
        method: "POST",
        headers: window.AdminSession.authHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ confirm: "RESET", mode }),
      }),
    );
    resetDialog.close();
    const label = mode === "full_wipe" ? "deleted" : "reset";
    const rows = Number(result.affected_rows ?? 0);
    showStatus(
      resetMessage,
      `Batch reset complete: ${rows} student record${rows === 1 ? "" : "s"} ${label}. Admin accounts and settings were untouched.`,
      "success",
    );
  } catch (error) {
    resetDialogError.textContent =
      error instanceof Error ? error.message : "Could not reset batch.";
    resetDialogError.hidden = false;
    confirmResetButton.disabled = resetConfirmInput.value !== "RESET";
  } finally {
    confirmResetButton.textContent = "Confirm Reset";
  }
}

if (window.AdminSession.requireToken()) {
  window.AdminSession.bindSignOutButton("#sign-out-button");

  r1WeightInput.addEventListener("input", updateWeightSumWarning);
  r2WeightInput.addEventListener("input", updateWeightSumWarning);
  settingsForm.addEventListener("submit", saveSettings);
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
