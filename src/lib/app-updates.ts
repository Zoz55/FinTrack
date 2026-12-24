import { registerSW } from 'virtual:pwa-register';

// A new worker can take control of several tabs at once. Each tab decides
// when its own page can reload without interrupting a draft or a cloud save.
export function startUpdates(isBusy: () => boolean) {
  if (!('serviceWorker' in navigator)) return;
  let registration: ServiceWorkerRegistration | undefined;
  let stopped = false;
  let checking = false;
  let lastCheck = 0;
  let reloadTimer: number | undefined;
  const ready = () => navigator.onLine && document.visibilityState === 'visible';

  async function check() {
    if (!registration || checking || !ready() || Date.now() - lastCheck < 60_000) return;
    lastCheck = Date.now();
    checking = true;
    try { await registration.update(); }
    catch { lastCheck = 0; } // Keep using the active version on a failed network check.
    finally { checking = false; }
  }
  function reconnect() {
    lastCheck = 0;
    void check();
  }
  function reloadWhenIdle() {
    if (stopped || reloadTimer !== undefined) return;
    reloadTimer = window.setInterval(() => {
      if (!ready() || isBusy() || document.querySelector('dialog[open], .app-shell[aria-busy="true"]')) return;
      if (Array.from(document.querySelectorAll<HTMLInputElement>('.scenario-controls input')).some(input => input.value)) return;
      window.clearInterval(reloadTimer);
      window.location.reload();
    }, 1500);
  }

  registerSW({
    immediate: true,
    onNeedReload: reloadWhenIdle,
    onRegisteredSW(_url, value) {
      registration = value;
      lastCheck = Date.now();
    }
  });
  const timer = window.setInterval(check, 15 * 60_000);
  document.addEventListener('visibilitychange', check);
  window.addEventListener('focus', check);
  window.addEventListener('online', reconnect);
  return () => {
    stopped = true;
    window.clearInterval(timer);
    window.clearInterval(reloadTimer);
    document.removeEventListener('visibilitychange', check);
    window.removeEventListener('focus', check);
    window.removeEventListener('online', reconnect);
  };
}
