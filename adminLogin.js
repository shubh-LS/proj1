const form = document.getElementById("adminLoginForm");
const emailInput = document.getElementById("adminEmail");
const passwordInput = document.getElementById("adminPassword");
const submitButton = document.getElementById("loginSubmit");
const errorBox = document.getElementById("login-error");

function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
}

function clearError() {
  errorBox.textContent = "";
  errorBox.hidden = true;
}

async function checkExistingSession() {
  const token = window.AdminSession.getToken();
  if (!token) {
    return;
  }
  try {
    const response = await fetch(`${window.AdminSession.getApiBaseUrl()}/api/auth/me`, {
      headers: window.AdminSession.authHeaders(),
    });
    if (response.ok) {
      window.location.replace("registrations.html");
      return;
    }
    window.AdminSession.clearSession();
  } catch (_err) {
    // Keep the user on login page if the API is temporarily unreachable.
  }
}

form.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearError();

  const email = emailInput.value.trim();
  const password = passwordInput.value;

  if (!email || !password) {
    showError("Please enter both your email and password.");
    return;
  }

  submitButton.disabled = true;
  submitButton.textContent = "Signing in...";

  try {
    const response = await fetch(`${window.AdminSession.getApiBaseUrl()}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });

    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const detail = Array.isArray(data.detail)
        ? data.detail.map((issue) => issue.msg).join("; ")
        : data.detail;
      throw new Error(detail || `Login failed (${response.status}).`);
    }

    if (!data.access_token) {
      throw new Error("Login succeeded but no session token was returned.");
    }

    window.AdminSession.setSession(data);
    window.location.href = "registrations.html";
  } catch (error) {
    showError(
      error instanceof Error
        ? error.message
        : "Unable to sign in. Check that the backend server is running.",
    );
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Login";
  }
});

checkExistingSession();
