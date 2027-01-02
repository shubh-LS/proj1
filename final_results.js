const resultsBody = document.getElementById("results-body");
const selectedCount = document.getElementById("selected-count");
const quotaCount = document.getElementById("quota-count");
const totalCount = document.getElementById("total-count");
const formulaDisplay = document.getElementById("formula-display");
const pageMessage = document.getElementById("page-message");
const searchInput = document.getElementById("search-input");
const statusFilter = document.getElementById("status-filter");
const exportCsvButton = document.getElementById("export-csv-button");
const printButton = document.getElementById("print-button");

const branchNames = [
  "Computer Science and Engineering",
  "Electronics and Communication Engineering",
  "Electrical Engineering",
  "Electrical Engineering with E-Mobility",
  "Mechanical Engineering",
  "Civil Engineering",
  "Chemical Engineering",
  "Materials and Metallurgical Engineering",
  "Energy and Electrical Vehicle Engineering",
  "Mathematics and Data Science (Dual Degree)",
  "Engineering and Computational Mechanics (Dual Degree)",
  "Bachelor of Architecture (B.Arch)",
  "Bachelor of Planning (B.Plan)",
  "Master of Computer Applications (MCA)",
  "Master of Business Administration (MBA)",
  "Master of Technology (M.Tech)",
  "Master of Planning (M.Plan)",
  "Master of Science (M.Sc)",
  "Ph.D",
];

let results = [];

function apiUrl(path) {
  return `${window.AdminSession.getApiBaseUrl()}${path}`;
}

function displayBranch(branch) {
  const legacyIndex = Number(branch) - 1;
  if (/^\d+$/.test(String(branch)) && branchNames[legacyIndex]) {
    return branchNames[legacyIndex];
  }
  return branch ?? "";
}

function showPageMessage(message, type = "error") {
  pageMessage.textContent = message;
  pageMessage.className = "page-message";
  if (type === "success") {
    pageMessage.classList.add("message-success");
  }
  pageMessage.hidden = false;
}

function clearPageMessage() {
  pageMessage.textContent = "";
  pageMessage.className = "page-message";
  pageMessage.hidden = true;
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

function createTextCell(value, className) {
  const cell = document.createElement("td");
  if (className) cell.className = className;
  cell.textContent = value || "—";
  return cell;
}

function getSearchText(item) {
  return [
    item.chest_number ?? "",
    item.scholar_number ?? "",
    item.name ?? "",
    displayBranch(item.branch),
  ]
    .join(" ")
    .toLocaleLowerCase();
}

function renderResults() {
  const query = searchInput.value.trim().toLocaleLowerCase();
  const filter = statusFilter.value;

  const visible = results.filter((item) => {
    if (filter !== "all" && item.status !== filter) return false;
    return !query || getSearchText(item).includes(query);
  });

  resultsBody.replaceChildren();

  if (visible.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.className = "empty-state";
    cell.colSpan = 10;
    cell.textContent = results.length
      ? "No results match your search or status filter."
      : "No participants registered yet.";
    row.append(cell);
    resultsBody.append(row);
    return;
  }

  for (const item of visible) {
    const row = document.createElement("tr");
    row.append(
      createTextCell(String(item.rank), "rank-cell"),
      createTextCell(item.chest_number || "—", "numeric-cell"),
      createTextCell(item.scholar_number),
      createTextCell(item.name),
      createTextCell(displayBranch(item.branch)),
      createTextCell(item.year),
      createTextCell(Number(item.round1_final_score || 0).toFixed(2), "numeric-cell"),
      createTextCell(Number(item.round2_final_score || 0).toFixed(2), "numeric-cell"),
      createTextCell(Number(item.total_final_score || 0).toFixed(2), "total-score-cell"),
    );

    const statusCell = document.createElement("td");
    const badge = document.createElement("span");
    const isSelected = item.status === "Selected";
    badge.className = `status-pill ${isSelected ? "status-selected" : "status-not-selected"}`;
    badge.textContent = item.status;
    statusCell.append(badge);
    row.append(statusCell);

    resultsBody.append(row);
  }
}

async function loadResults() {
  clearPageMessage();
  try {
    const data = await readResponse(
      await fetch(apiUrl("/api/results"), {
        headers: window.AdminSession.authHeaders(),
      }),
    );

    results = Array.isArray(data.results) ? data.results : [];
    const summary = data.summary || {};
    const settings = data.settings || {};

    selectedCount.textContent = String(summary.selected ?? 0);
    quotaCount.textContent = String(summary.quota ?? settings.max_selection_quota ?? 50);
    totalCount.textContent = String(summary.total ?? results.length);
    if (settings.round1_weight !== undefined && settings.round2_weight !== undefined) {
      formulaDisplay.textContent = `Total = (R1 \u00d7 ${settings.round1_weight}) + (R2 \u00d7 ${settings.round2_weight})`;
    }
    renderResults();
  } catch (error) {
    results = [];
    selectedCount.textContent = "0";
    totalCount.textContent = "0";
    renderResults();
    showPageMessage(
      `Could not load final results. ${
        error instanceof Error ? error.message : "Check that the backend is running."
      }`,
      "error",
    );
  }
}

async function exportCsv() {
  clearPageMessage();
  exportCsvButton.disabled = true;
  exportCsvButton.textContent = "Exporting...";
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
      throw new Error(data.detail || `Export failed (${response.status}).`);
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "manit_gym_final_results.csv";
    document.body.append(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    showPageMessage("Final Results CSV downloaded.", "success");
  } catch (error) {
    showPageMessage(
      error instanceof Error ? error.message : "Could not export CSV.",
      "error",
    );
  } finally {
    exportCsvButton.disabled = false;
    exportCsvButton.textContent = "Export CSV";
  }
}

if (window.AdminSession.requireToken()) {
  window.AdminSession.bindSignOutButton("#sign-out-button");
  searchInput.addEventListener("input", renderResults);
  statusFilter.addEventListener("change", renderResults);
  exportCsvButton.addEventListener("click", exportCsv);
  printButton.addEventListener("click", () => window.print());

  loadResults();
}
