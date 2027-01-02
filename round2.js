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
let multipliers = { pushup_points: 1, crunch_points: 1 };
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

function computeRound2(pushups, crunches) {
  return Math.round((
    Number(pushups || 0) * multipliers.pushup_points
    + Number(crunches || 0) * multipliers.crunch_points
  ) * 100) / 100;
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

async function saveRound2Score(student, pushupsInput, crunchesInput, saveBtn, indicator) {
  const pushups = Number(pushupsInput.value);
  const crunches = Number(crunchesInput.value);
  if (!Number.isInteger(pushups) || pushups < 0 || !Number.isInteger(crunches) || crunches < 0) {
    flashIndicator(indicator, "Invalid", true);
    (!Number.isInteger(pushups) || pushups < 0 ? pushupsInput : crunchesInput).focus();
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
          body: JSON.stringify({ pushups, crunches }),
        },
      ),
    );
    Object.assign(student, updated);
    pushupsInput.value = String(updated.pushups ?? 0);
    crunchesInput.value = String(updated.crunches ?? 0);
    const row = pushupsInput.closest("tr");
    const printValues = row.querySelectorAll(".print-score-value");
    printValues[0].textContent = String(updated.pushups ?? 0);
    printValues[1].textContent = String(updated.crunches ?? 0);
    row.querySelector(".r2-score-value").textContent = formatInputScore(updated.round2_final_score);
    row.querySelector(".total-score-cell").textContent = formatInputScore(updated.total_final_score);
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
    cell.colSpan = 10;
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

    const pushupsCell = document.createElement("td");
    pushupsCell.className = "round2-input-cell";
    const pushupsPrint = document.createElement("span");
    pushupsPrint.className = "print-score-value";
    pushupsPrint.textContent = String(student.pushups ?? 0);
    const pushupsWrap = document.createElement("div");
    pushupsWrap.className = "score-cell-wrap";
    const pushupsInput = document.createElement("input");
    pushupsInput.type = "number";
    pushupsInput.className = "score-input";
    pushupsInput.min = "0";
    pushupsInput.step = "1";
    pushupsInput.value = String(student.pushups ?? 0);
    pushupsInput.setAttribute("aria-label", `Pushups for ${student.name}`);
    pushupsWrap.append(pushupsInput);
    pushupsCell.append(pushupsPrint, pushupsWrap);

    const crunchesCell = document.createElement("td");
    crunchesCell.className = "round2-input-cell";
    const crunchesPrint = document.createElement("span");
    crunchesPrint.className = "print-score-value";
    crunchesPrint.textContent = String(student.crunches ?? 0);
    const crunchesWrap = document.createElement("div");
    crunchesWrap.className = "score-cell-wrap";
    const crunchesInput = document.createElement("input");
    crunchesInput.type = "number";
    crunchesInput.className = "score-input";
    crunchesInput.min = "0";
    crunchesInput.step = "1";
    crunchesInput.value = String(student.crunches ?? 0);
    crunchesInput.setAttribute("aria-label", `Crunches for ${student.name}`);
    crunchesWrap.append(crunchesInput);
    crunchesCell.append(crunchesPrint, crunchesWrap);

    const scoreCell = document.createElement("td");
    const scoreValue = document.createElement("span");
    scoreValue.className = "r2-score-value";
    scoreValue.textContent = formatInputScore(student.round2_final_score);

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "button button-primary button-sm";
    saveBtn.textContent = "Save";

    const indicator = document.createElement("span");
    indicator.className = "save-indicator round2-save-indicator";
    indicator.setAttribute("role", "status");
    indicator.setAttribute("aria-live", "polite");

    const actionsCell = document.createElement("td");
    actionsCell.className = "actions-column";
    const actions = document.createElement("div");
    actions.className = "round2-actions";
    actions.append(saveBtn, indicator);

    const totalCell = document.createElement("td");
    totalCell.className = "total-score-cell";
    totalCell.textContent = Number(student.total_final_score || 0).toFixed(2);

    const updateLiveScore = () => {
      const r2 = computeRound2(pushupsInput.value, crunchesInput.value);
      if (Number.isFinite(r2)) {
        scoreValue.textContent = formatInputScore(r2);
        totalCell.textContent = formatInputScore(Number(student.round1_final_score || 0) + r2);
      }
    };
    pushupsInput.addEventListener("input", updateLiveScore);
    crunchesInput.addEventListener("input", updateLiveScore);

    const triggerSave = () =>
      saveRound2Score(student, pushupsInput, crunchesInput, saveBtn, indicator);
    saveBtn.addEventListener("click", triggerSave);
    for (const input of [pushupsInput, crunchesInput]) input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        triggerSave();
      }
    });

    scoreCell.append(scoreValue);
    actionsCell.append(actions);
    row.append(pushupsCell, crunchesCell, scoreCell, totalCell, actionsCell);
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

    multipliers = {
      pushup_points: Number(settingsData.pushup_points ?? 1),
      crunch_points: Number(settingsData.crunch_points ?? 1),
    };
    formulaDisplay.textContent = "Total = R1 + R2";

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
