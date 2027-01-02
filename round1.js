const round1Body = document.getElementById("round1-body");
const scoredCount = document.getElementById("scored-count");
const pendingCount = document.getElementById("pending-count");
const pageMessage = document.getElementById("page-message");
const searchInput = document.getElementById("search-input");
const sortField = document.getElementById("sort-field");
const sortOrderToggle = document.getElementById("sort-order-toggle");
const assignChestButton = document.getElementById("assign-chest-button");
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
let sortDirection = "asc";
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

function formatScore(value) {
  const num = Number(value ?? 0);
  if (!Number.isFinite(num)) return "0";
  return Number.isInteger(num) ? String(num) : num.toFixed(2).replace(/\.?0+$/, "");
}

function showPageMessage(message, type = "error") {
  pageMessage.textContent = message;
  pageMessage.className = "page-message";
  if (type === "success") {
    pageMessage.classList.add("message-success");
  } else if (type === "warning") {
    pageMessage.classList.add("message-warning");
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

function updateSummaryCounts() {
  const scored = students.filter((s) => Number(s.round1_final_score || 0) > 0).length;
  const pending = Math.max(0, students.length - scored);
  scoredCount.textContent = String(scored);
  pendingCount.textContent = String(pending);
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
  const field = sortField.value;
  const direction = sortDirection === "asc" ? 1 : -1;

  return students
    .filter((student) => !query || getSearchText(student).includes(query))
    .slice()
    .sort((first, second) => {
      if (field === "round1_final_score") {
        const diff = Number(first.round1_final_score || 0) - Number(second.round1_final_score || 0);
        if (diff !== 0) return direction * diff;
        return compareValues(first.scholar_number, second.scholar_number);
      }
      if (field === "chest_number") {
        const aEmpty = !String(first.chest_number ?? "").trim();
        const bEmpty = !String(second.chest_number ?? "").trim();
        if (aEmpty !== bEmpty) return aEmpty ? 1 : -1;
      }
      const firstValue = field === "branch" ? displayBranch(first.branch) : first[field];
      const secondValue = field === "branch" ? displayBranch(second.branch) : second[field];
      return direction * compareValues(firstValue ?? "", secondValue ?? "");
    });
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

async function saveRound1Score(student, input, saveBtn, indicator, printSpan) {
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
        apiUrl(`/api/students/${encodeURIComponent(student.scholar_number)}/round1`),
        {
          method: "PUT",
          headers: window.AdminSession.authHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ round1_final_score: numericValue }),
        },
      ),
    );
    Object.assign(student, updated);
    input.value = formatScore(updated.round1_final_score);
    printSpan.textContent = Number(updated.round1_final_score || 0).toFixed(2);
    updateSummaryCounts();
    flashIndicator(indicator, "Saved", false);
  } catch (error) {
    flashIndicator(indicator, "Error", true);
    showPageMessage(
      error instanceof Error ? error.message : "Could not save Round 1 score.",
      "error",
    );
  } finally {
    saveBtn.disabled = false;
  }
}

function renderRows() {
  const visibleStudents = getVisibleStudents();
  round1Body.replaceChildren();

  if (visibleStudents.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.className = "empty-state";
    cell.colSpan = 6;
    cell.textContent = students.length
      ? "No participants match your search."
      : "No participants registered yet.";
    row.append(cell);
    round1Body.append(row);
    return;
  }

  for (const student of visibleStudents) {
    const row = document.createElement("tr");
    row.append(
      createTextCell(student.chest_number || "—", "numeric-cell"),
      createTextCell(student.scholar_number),
      createTextCell(student.name),
      createTextCell(displayBranch(student.branch)),
      createTextCell(student.year),
    );

    const scoreCell = document.createElement("td");
    const printSpan = document.createElement("span");
    printSpan.className = "print-score-value";
    printSpan.textContent = Number(student.round1_final_score || 0).toFixed(2);

    const wrap = document.createElement("div");
    wrap.className = "score-cell-wrap";

    const input = document.createElement("input");
    input.type = "number";
    input.className = "score-input";
    input.min = "0";
    input.step = "any";
    input.value = formatScore(student.round1_final_score);
    input.setAttribute("aria-label", `Round 1 final score for ${student.name}`);

    const saveBtn = document.createElement("button");
    saveBtn.type = "button";
    saveBtn.className = "button button-primary button-sm";
    saveBtn.textContent = "Save";

    const indicator = document.createElement("span");
    indicator.className = "save-indicator";
    indicator.setAttribute("role", "status");
    indicator.setAttribute("aria-live", "polite");

    const triggerSave = () => saveRound1Score(student, input, saveBtn, indicator, printSpan);
    saveBtn.addEventListener("click", triggerSave);
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") {
        event.preventDefault();
        triggerSave();
      }
    });

    wrap.append(input, saveBtn, indicator);
    scoreCell.append(printSpan, wrap);
    row.append(scoreCell);
    round1Body.append(row);
  }
}

async function loadStudents() {
  clearPageMessage();
  try {
    const response = await fetch(apiUrl("/api/students"), {
      headers: window.AdminSession.authHeaders(),
    });
    const data = await readResponse(response);
    if (!Array.isArray(data)) {
      throw new Error("Server returned an invalid participant list.");
    }
    students = data;
    updateSummaryCounts();
    renderRows();
  } catch (error) {
    students = [];
    updateSummaryCounts();
    renderRows();
    showPageMessage(
      `Could not load Round 1 roster. ${
        error instanceof Error ? error.message : "Check that the backend is running."
      }`,
      "error",
    );
  }
}

async function assignChestNumbers() {
  clearPageMessage();
  assignChestButton.disabled = true;
  assignChestButton.textContent = "Assigning...";
  try {
    const result = await readResponse(
      await fetch(apiUrl("/api/students/assign-chest-numbers"), {
        method: "POST",
        headers: window.AdminSession.authHeaders(),
      }),
    );
    const count = Number(result.assigned_count || 0);
    if (count > 0) {
      showPageMessage(
        `Assigned ${count} new chest number${count === 1 ? "" : "s"}. Next available: ${result.next_chest_number}.`,
        "success",
      );
    } else {
      showPageMessage("All registered participants already have chest numbers.", "warning");
    }
    await loadStudentsPreserveMessage();
  } catch (error) {
    showPageMessage(
      error instanceof Error ? error.message : "Could not assign chest numbers.",
      "error",
    );
  } finally {
    assignChestButton.disabled = false;
    assignChestButton.textContent = "Assign Chest Numbers";
  }
}

async function loadStudentsPreserveMessage() {
  try {
    const response = await fetch(apiUrl("/api/students"), {
      headers: window.AdminSession.authHeaders(),
    });
    const data = await readResponse(response);
    if (Array.isArray(data)) {
      students = data;
      updateSummaryCounts();
      renderRows();
    }
  } catch (error) {
    showPageMessage(
      error instanceof Error ? error.message : "Could not refresh roster.",
      "error",
    );
  }
}

if (window.AdminSession.requireToken()) {
  window.AdminSession.bindSignOutButton("#sign-out-button");
  searchInput.addEventListener("input", renderRows);
  sortField.addEventListener("change", renderRows);
  sortOrderToggle.addEventListener("click", () => {
    sortDirection = sortDirection === "asc" ? "desc" : "asc";
    updateSortToggleUI();
    renderRows();
  });
  assignChestButton.addEventListener("click", assignChestNumbers);
  printButton.addEventListener("click", () => window.print());

  updateSortToggleUI();
  loadStudents();
}
