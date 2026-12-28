export function clearAuthSession() {
  if (typeof window === "undefined") return;
  localStorage.removeItem("token");
  localStorage.removeItem("user");
  sessionStorage.removeItem("readerFiles");
  window.dispatchEvent(new Event("auth-change"));
}

export function setAuthSession(data: { token?: string; user?: string }) {
  if (!data?.token || !data.user) throw new Error("Sign-in did not return a valid session. Please try again.");
  sessionStorage.removeItem("readerFiles");
  localStorage.setItem("token", data.token);
  localStorage.setItem("user", data.user);
  window.dispatchEvent(new Event("auth-change"));
}

function readToken(): string | null {
  return typeof window === "undefined" ? null : localStorage.getItem("token");
}

/**
 * Calls `onChange` when the signed-in account changes: in this tab (sign-in,
 * sign-out, expired session) or in another tab, where the browser only emits
 * a `storage` event.
 */
export function subscribeToAccountChanges(onChange: (token: string | null) => void): () => void {
  if (typeof window === "undefined") return () => {};
  let current = readToken();
  const check = () => {
    const token = readToken();
    if (token === current) return;
    current = token;
    onChange(token);
  };
  window.addEventListener("auth-change", check);
  window.addEventListener("storage", check);
  return () => {
    window.removeEventListener("auth-change", check);
    window.removeEventListener("storage", check);
  };
}
