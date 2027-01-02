const round2Body = document.getElementById("round2-body");
const r2ScoredCount = document.getElementById("r2-scored-count");
const showingCount = document.getElementById("showing-count");
const formulaDisplay = document.getElementById("formula-display");
const pageMessage = document.getElementById("page-message");
const searchInput = document.getElementById("search-input");
const filterMode = document.getElementById("filter-mode");
const sortField = document.getElementById("sort-field");
const sortOrderToggle = document.getElementById("sort-order-toggle");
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

let students = [];
let weights = { round1_weight: 0.4, round2_weight: 0.6 };
let sortDirection = "desc";
const indicatorTimers = new WeakMap();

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

function formatInputScore(value) {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "0";
  return Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, "");
}

function computeTotal(r1, r2) {
  const total = Number(r1 || 0) * weights.round1_weight + Number(r2 || 0) * weights.round2_weight;
  return Math.round(total * 100) / 100;
}

function updateFormulaLabel() {
  formulaDisplay.textContent = `Total = (R1 \u00d7 ${weights.round1_weight}) + (R2 \u00d7 ${weights.round2_weight})`;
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

function compareValues(first, second) {
  return new Intl.Collator(undefined, {
    numeric: true,
    sensitivity: "base",
  }).compare(String(first ?? ""), String(second ?? ""));
}

function getSearchText(student) {
  return [
    student.chest_number ?? "",
    student.scholar_number ?? "",
    student.name ?? "",
    displayBranch(student.branch),
  ]
    .join(" ")
    .toLocaleLowerCase();
}

function getVisibleStudents() {
  const query = searchInput.value.trim().toLocaleLowerCase();
  const mode = filterMode.value;
  const field = sortField.value;
  const direction = sortDirection === "asc" ? 1 : -1;

  return students
    .filter((student) => {
      if (mode === "scored_r1" && Number(student.round1_final_score || 0) <= 0) {
        return false;
      }
      return !query || getSearchText(student).includes(query);
    })
    .slice()
    .sort((first, second) => {
      if (
        field === "round1_final_score" ||
        field === "round2_final_score" ||
        field === "total_final_score"
      ) {
        const diff = Number(first[field] || 0) - Number(second[field] || 0);
        if (diff !== 0) return direction * diff;
        return compareValues(first.scholar_number, second.scholar_number);
      }
      if (field === "chest_number") {
        const aEmpty = !String(first.chest_number ?? "").trim();
        const bEmpty = !String(second.chest_number ?? "").trim();
        if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
      }
      return direction * compareValues(first[field] ?? "", second[field] ?? "");
    });
}

function updateCounts(visibleLength) {
  const scoredR2 = students.filter((s) => Number(s.round2_final_score || 0) > 0).length;
  r2ScoredCount.textContent = String(scoredR2);
  showingCount.textContent = String(visibleLength);
}

function updateSortToggleUI() {
  const isAsc = sortDirection === "asc";
  sortOrderToggle.dataset.order = sortDirection;
  sortOrderToggle.textContent = isAsc ? "\u2191 Asc" : "\u2193 Desc";
  sortOrderToggle.setAttribute(
    "aria-label",
    `Sort direction: ${isAsc ? "Ascending" : "Descending"}. Click to toggle.`,
  );
}

function createTextCell(value, className) {
  const cell = document.createElement("td");
  if (className) cell.className = className;
  cell.textContent = value || "—";
  return cell;
}

function flashIndicator(indicator, text, isError = false) {
  const prevTimer = indicatorTimers.get(indicator);
  if (prevTimer) clearTimeout(prevTimer);

  indicator.textContent = text;
  indicator.classList.toggle("is-error", isError);
  indicator.classList.add("visible");

  if (!isError) {
    const timer = setTimeout(() => {
      indicator.classList.remove("visible");
    }, 2200);
    indicatorTimers.set(indicator, timer);
  }
}

async function saveRound2Score(student, input, saveBtn, indicator, printSpan, totalCell) {
  const rawValue = input.value.trim();
  const numericValue = rawValue === "" ? 0 : Number(rawValue);
  if (!Number.isFinite(numericValue) || numericValue < 0) {
    flashIndicator(indicator, "Invalid", true);
    input.focus();
    return;
  }

  saveBtn.disabled = true;
  indicator.textContent = "Saving...";
  indicator.classList.remove("is-error");
  indicator.classList.add("visible");

  try {
    const updated = await readResponse(
      await fetch(
        apiUrl(`/api/students/${encodeURIComponent(student.scholar_number)}/round2`),
        {
          method: "PUT",
          headers: window.AdminSession.authHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ round2_final_score: numericValue }),
        },
      ),
    );
    Object.assign(student, updated);
    input.value = formatInputScore(updated.round2_final_score);
    printSpan.textContent = Number(updated.round2_final_score || 0).toFixed(2);
    totalCell.textContent = Number(updated.total_final_score || 0).toFixed(2);
    const scoredR2 = students.filter((s) => Number(s.round2_final_score || 0) > 0).length;
    r2ScoredCount.textContent = String(scoredR2);
    flashIndicator(indicator, "Saved", false);
  } catch (error) {
    flashIndicator(indicator, "Error", true);
    showPageMessage(
      error instanceof Error ? error.message : "Could not save Round 2 score.",
      "error",
    );
  } finally {
    saveBtn.disabled = false;
  }
}

function renderRows() {
  const visibleStudents = getVisibleStudents();
  updateCounts(visibleStudents.length);
  round2Body.replaceChildren();

  if (visibleStudents.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.className = "empty-state";
    cell.colSpan = 7;
    cell.textContent = students.length
      ? "No participants match your filter or search."
      : "No participants registered yet.";
    row.append(cell);
    round2Body.append(row);
    return;
  }

  for (const student of visibleStudents) {
    const row = document.createElement("tr");
    row.append(
      createTextCell(student.chest_number || "—", "numeric-cell"),
      createTextCell(student.scholar_number),
      createTextCell(student.name),
      createTextCell(displayBranch(student.branch)),
      createTextCell(Number(student.round1_final_score || 0).toFixed(2), "numeric-cell"),
    );

    const scoreCell = document.createElement("td");
    const printSpan = document.createElement("span");
    printSpan.className = "print-score-value";
    printSpan.textContent = Number(student.round2_final_score || 0).toFixed(2);

    const wrap = document.createElement("div");
    wrap.className = "score-cell-wrap";

    const input = document.createElement("input");
    input.type = "number";
    input.className = "score-input";
    input.min = "0";
    input.step = "any";
    input.value = formatInputScore(student.round2_final_score);
    input.setAttribute("aria-label", `Round 2 final score for ${student.name}`);

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "button button-primary button-sm";
    saveBtn.textContent = "Save";

    const indicator = document.createElement("span");
    indicator.className = "save-indicator";
    indicator.setAttribute("role", "status");
    indicator.setAttribute("aria-live", "polite");

    const totalCell = document.createElement("td");
    totalCell.className = "total-score-cell";
    totalCell.textContent = Number(student.total_final_score || 0).toFixed(2);

    // Live-compute total final score as admin types
    input.addEventListener("input", () => {
      const val = input.value.trim() === "" ? 0 : Number(input.value);
      if (Number.isFinite(val) && val >= 0) {
        totalCell.textContent = computeTotal(student.round1_final_score, val).toFixed(2);
      }
    });

    const triggerSave = () =>
      saveRound2Score(student, input, saveBtn, indicator, printSpan, totalCell);
    saveBtn.addEventListener("click", triggerSave);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        triggerSave();
      }
    });

    wrap.append(input, saveBtn, indicator);
    scoreCell.append(printSpan, wrap);
    row.append(scoreCell, totalCell);
    round2Body.append(row);
  }
}

async function loadData() {
  clearPageMessage();
  try {
    const [settingsRes, studentsRes] = await Promise.all([
      fetch(apiUrl("/api/settings"), { headers: window.AdminSession.authHeaders() }),
      fetch(apiUrl("/api/students"), { headers: window.AdminSession.authHeaders() }),
    ]);
    const settingsData = await readResponse(settingsRes);
    const studentsData = await readResponse(studentsRes);

    weights = {
      round1_weight: Number(settingsData.round1_weight),
      round2_weight: Number(settingsData.round2_weight),
    };
    updateFormulaLabel();

    if (!Array.isArray(studentsData)) {
      throw new Error("Server returned an invalid participant list.");
    }
    students = studentsData;
    renderRows();
  } catch (error) {
    students = [];
    renderRows();
    showPageMessage(
      `Could not load Round 2 data. ${
        error instanceof Error ? error.message : "Check that the backend is running."
      }`,
      "error",
    );
  }
}

if (window.AdminSession.requireToken()) {
  window.AdminSession.bindSignOutButton("#sign-out-button");
  searchInput.addEventListener("input", renderRows);
  filterMode.addEventListener("change", renderRows);
  sortField.addEventListener("change", renderRows);
  sortOrderToggle.addEventListener("click", () => {
    sortDirection = sortDirection === "asc" ? "desc" : "asc";
    updateSortToggleUI();
    renderRows();
  });
  printButton.addEventListener("click", () => window.print());

  updateSortToggleUI();
  loadData();
}
