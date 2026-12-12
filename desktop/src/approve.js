// Isolated PR & publish confirmation controller.

function invokeTauri(cmd, args = {}) {
  const api = globalThis.__TAURI__?.core;
  if (!api || typeof api.invoke !== "function") {
    return Promise.resolve({ ok: true, preview: true });
  }
  return api.invoke(cmd, args);
}

export function bindApproveControls() {
  const statusEl = document.getElementById("approve-status");
  const confirmBtn = document.getElementById("btn-confirm-approve");
  const cancelBtn = document.getElementById("btn-cancel-approve");

  confirmBtn?.addEventListener("click", async () => {
    const res = await invokeTauri("submit_approve_decision", { approved: true });
    if (statusEl) statusEl.textContent = res?.ok ? "Approved by User" : "Decision Recorded";
  });

  cancelBtn?.addEventListener("click", async () => {
    await invokeTauri("submit_approve_decision", { approved: false });
    if (statusEl) statusEl.textContent = "Cancelled";
  });
}

if (typeof document !== "undefined") {
  document.addEventListener("DOMContentLoaded", bindApproveControls);
}
