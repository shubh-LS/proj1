const registrationsBody = document.getElementById("registrations-body");
const registrationCount = document.getElementById("registration-count");
const pageMessage = document.getElementById("page-message");
const searchInput = document.getElementById("search-input");
const sortField = document.getElementById("sort-field");
const sortOrderToggle = document.getElementById("sort-order-toggle");
const studentDialog = document.getElementById("student-dialog");
const studentForm = document.getElementById("student-form");
const formMessage = document.getElementById("form-message");
const dialogTitle = document.getElementById("dialog-title");
const saveButton = document.getElementById("save-button");
const scholarNumberInput = studentForm.elements.scholar_number;
const chestNumberField = document.getElementById("chest-number-field");
const chestNumberInput = studentForm.elements.chest_number;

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
let editingScholarNumber = null;
let sortDirection = "asc";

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

function showPageMessage(message) {
  pageMessage.textContent = message;
  pageMessage.hidden = false;
}

function clearPageMessage() {
  pageMessage.textContent = "";
  pageMessage.hidden = true;
}

function showFormMessage(message) {
  formMessage.textContent = message;
  formMessage.hidden = false;
}

function clearFormMessage() {
  formMessage.textContent = "";
  formMessage.hidden = true;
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
  ].join(" ").toLocaleLowerCase();
}

function getVisibleStudents() {
  const query = searchInput.value.trim().toLocaleLowerCase();
  const field = sortField.value;
  const direction = sortDirection === "asc" ? 1 : -1;

  return students
    .filter((student) => !query || getSearchText(student).includes(query))
    .slice()
    .sort((first, second) => {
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

function toggleSortOrder() {
  sortDirection = sortDirection === "asc" ? "desc" : "asc";
  updateSortToggleUI();
  renderStudents();
}

function createIconButton(label, className, iconMarkup) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `icon-button ${className}`;
  button.setAttribute("aria-label", label);
  button.title = label;
  button.innerHTML = iconMarkup;
  return button;
}

function createTextCell(value) {
  const cell = document.createElement("td");
  cell.textContent = value || "—";
  return cell;
}

function renderStudents() {
  const visibleStudents = getVisibleStudents();
  registrationsBody.replaceChildren();

  if (visibleStudents.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");
    cell.className = "empty-state";
    cell.colSpan = 7;
    cell.textContent = students.length
      ? "No registrations match your search."
      : "No registrations found.";
    row.append(cell);
    registrationsBody.append(row);
    return;
  }

  for (const student of visibleStudents) {
    const row = document.createElement("tr");
    row.append(
      createTextCell(student.chest_number || "—"),
      createTextCell(student.scholar_number),
      createTextCell(student.name),
      createTextCell(student.year),
      createTextCell(displayBranch(student.branch)),
      createTextCell(student.ph_no),
    );

    const actionsCell = document.createElement("td");
    actionsCell.className = "actions-column";
    const actions = document.createElement("div");
    actions.className = "row-actions";
    const editButton = createIconButton(
      "Edit participant",
      "edit-button",
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L8 18l-4 1 1-4Z"/></svg>',
    );
    const deleteButton = createIconButton(
      "Delete participant",
      "delete-button",
      '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="m19 6-1 14H6L5 6"/><path d="M10 11v5M14 11v5"/></svg>',
    );
    editButton.addEventListener("click", () => openEditDialog(student));
    deleteButton.addEventListener("click", () => removeStudent(student));
    actions.append(editButton, deleteButton);
    actionsCell.append(actions);
    row.append(actionsCell);
    registrationsBody.append(row);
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
      throw new Error("The server returned an invalid registrations list.");
    }
    students = data;
    registrationCount.textContent = String(students.length);
    renderStudents();
  } catch (error) {
    students = [];
    registrationCount.textContent = "0";
    renderStudents();
    showPageMessage(
      `Could not load registrations. ${
        error instanceof Error ? error.message : "Check that the backend is running."
      }`,
    );
  }
}

function openAddDialog() {
  editingScholarNumber = null;
  studentForm.reset();
  scholarNumberInput.disabled = false;
  chestNumberField.hidden = true;
  chestNumberInput.required = false;
  dialogTitle.textContent = "ADD PARTICIPANT";
  saveButton.textContent = "Save participant";
  clearFormMessage();
  studentDialog.showModal();
}

function openEditDialog(student) {
  editingScholarNumber = student.scholar_number;
  studentForm.elements.name.value = student.name ?? "";
  scholarNumberInput.value = student.scholar_number ?? "";
  scholarNumberInput.disabled = true;
  chestNumberField.hidden = false;
  chestNumberInput.value = student.chest_number ?? "";
  chestNumberInput.required = Boolean(student.chest_number);
  studentForm.elements.branch.value = displayBranch(student.branch);
  studentForm.elements.year.value = student.year ?? "";
  studentForm.elements.gender.value = student.gender ?? "";
  studentForm.elements.ph_no.value = student.ph_no ?? "";
  studentForm.elements.email.value = student.email ?? "";
  dialogTitle.textContent = "EDIT PARTICIPANT";
  saveButton.textContent = "Save changes";
  clearFormMessage();
  studentDialog.showModal();
}

async function saveStudent(event) {
  event.preventDefault();
  clearFormMessage();
  saveButton.disabled = true;

  const formData = new FormData(studentForm);
  const payload = {
    scholar_number: editingScholarNumber ?? String(formData.get("scholar_number")).trim(),
    name: String(formData.get("name")).trim(),
    branch: String(formData.get("branch")),
    year: String(formData.get("year")),
    gender: String(formData.get("gender")).trim(),
    ph_no: String(formData.get("ph_no")).trim(),
    email: String(formData.get("email")).trim(),
  };
  const chestNumber = String(formData.get("chest_number") ?? "").trim();
  if (editingScholarNumber && chestNumber) {
    payload.chest_number = chestNumber;
  }
  const url = editingScholarNumber
    ? apiUrl(`/api/students/${encodeURIComponent(editingScholarNumber)}`)
    : apiUrl("/api/students");
  const method = editingScholarNumber ? "PUT" : "POST";

  try {
    const response = await fetch(url, {
      method,
      headers: window.AdminSession.authHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify(payload),
    });
    await readResponse(response);
    studentDialog.close();
    await loadStudents();
  } catch (error) {
    showFormMessage(
      error instanceof Error ? error.message : "Could not save the participant.",
    );
  } finally {
    saveButton.disabled = false;
  }
}

async function removeStudent(student) {
  const confirmed = window.confirm(
    `Delete registration for ${student.name} (${student.scholar_number})?`,
  );
  if (!confirmed) {
    return;
  }

  clearPageMessage();
  try {
    const response = await fetch(
      apiUrl(`/api/students/${encodeURIComponent(student.scholar_number)}`),
      {
        method: "DELETE",
        headers: window.AdminSession.authHeaders(),
      },
    );
    await readResponse(response);
    await loadStudents();
  } catch (error) {
    showPageMessage(
      error instanceof Error ? error.message : "Could not delete the participant.",
    );
  }
}

if (window.AdminSession.requireToken()) {
  window.AdminSession.bindSignOutButton("#sign-out-button");
  document.getElementById("add-button").addEventListener("click", openAddDialog);
  document.getElementById("print-button").addEventListener("click", () => window.print());
  document.getElementById("close-dialog").addEventListener("click", () => studentDialog.close());
  document.getElementById("cancel-dialog").addEventListener("click", () => studentDialog.close());
  studentForm.addEventListener("submit", saveStudent);
  searchInput.addEventListener("input", renderStudents);
  sortField.addEventListener("change", renderStudents);
  sortOrderToggle.addEventListener("click", toggleSortOrder);

  updateSortToggleUI();
  loadStudents();
}
