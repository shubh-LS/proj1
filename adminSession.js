(function () {
  const TOKEN_KEY = "admin_token";
  const EMAIL_KEY = "admin_email";
  const ROLE_KEY = "admin_role";

  function getApiBaseUrl() {
    return (window.API_BASE_URL || "http://127.0.0.1:8000").replace(/\/+$/, "");
  }

  function getToken() {
    return sessionStorage.getItem(TOKEN_KEY) || "";
  }

  function setSession(data) {
    if (data && data.access_token) {
      sessionStorage.setItem(TOKEN_KEY, data.access_token);
    }
    if (data && data.email) {
      sessionStorage.setItem(EMAIL_KEY, data.email);
    }
    if (data && data.role) {
      sessionStorage.setItem(ROLE_KEY, data.role);
    }
  }

  function clearSession() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(EMAIL_KEY);
    sessionStorage.removeItem(ROLE_KEY);
  }

  function redirectToLogin() {
    window.location.replace("admin_login.html");
  }

  function handleUnauthorized() {
    clearSession();
    redirectToLogin();
  }

  function requireToken() {
    const token = getToken();
    if (!token) {
      redirectToLogin();
      return null;
    }
    return token;
  }

  function authHeaders(extraHeaders) {
    const token = getToken();
    const headers = Object.assign({}, extraHeaders);
    if (token) {
      headers.Authorization = `Bearer ${token}`;
    }
    return headers;
  }

  async function logout() {
    const token = getToken();
    try {
      if (token) {
        await fetch(`${getApiBaseUrl()}/api/auth/logout`, {
          method: "POST",
          headers: { Authorization: `Bearer ${token}` },
        });
      }
    } catch (_err) {
      // Clear local session even if the network request fails.
    } finally {
      clearSession();
      redirectToLogin();
    }
  }

  function bindSignOutButton(selector) {
    const button = document.querySelector(selector || "#sign-out-button, .sign-out");
    if (!button) {
      return;
    }
    button.addEventListener("click", (event) => {
      event.preventDefault();
      button.disabled = true;
      logout();
    });
  }

  window.AdminSession = {
    getApiBaseUrl,
    getToken,
    setSession,
    clearSession,
    redirectToLogin,
    handleUnauthorized,
    requireToken,
    authHeaders,
    logout,
    bindSignOutButton,
  };
})();
