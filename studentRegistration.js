const form = document.getElementById("registration-form");
const statusMessage = document.getElementById("registration-status");

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const registrationData = Object.fromEntries(new FormData(form).entries());
  const branch = document.getElementById("branch");
  const payload = {
    scholar_number: registrationData.scholar_number.trim(),
    name: registrationData.name.trim(),
    branch: branch.selectedOptions[0].textContent.trim(),
    year: registrationData.year,
    gender: registrationData.gender.trim(),
    ph_no: registrationData.phone_number.trim(),
    email: registrationData.email.trim(),
  };

  statusMessage.textContent = "Saving registration...";

  try {
    const apiBaseUrl = String(window.API_BASE_URL || "").replace(/\/+$/, "");
    if (!apiBaseUrl) throw new Error("API base URL is not configured.");
    const response = await fetch(`${apiBaseUrl}/api/students`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    const data = await response.json();
    if (!response.ok) {
      const detail = Array.isArray(data.detail)
        ? data.detail.map((issue) => issue.msg).join("; ")
        : data.detail;
      throw new Error(detail || "Failed to save registration.");
    }

    form.reset();
    statusMessage.textContent = data.chest_number
      ? `Registration saved. Your system-assigned chest number is ${data.chest_number}.`
      : "Registration saved.";
  } catch (error) {
    statusMessage.textContent = `Error: ${
      error instanceof Error ? error.message : "Could not save registration."
    }`;
  }
});
