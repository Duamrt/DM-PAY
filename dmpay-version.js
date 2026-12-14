// DM Pay · versão, build e verificação de atualizações.
window.DMPAY_VERSION = 'v12140605';
(function () {
  const current = window.DMPAY_VERSION;
  const short = current.slice(0, 5);
  const isMobile = location.pathname.endsWith('/mobile.html');
  const serviceWorkers = navigator.serviceWorker;
  let checking = false;
  let pending = null;
  let reloadScheduled = false;

  console.info('[DM Pay] Versão ' + short + ' · build ' + current);

  function showBuild() {
    const mobileBuild = document.querySelector('[data-dmpay-build]');
    if (mobileBuild) {
      mobileBuild.textContent = short + ' · build ' + current.slice(1);
      return;
    }
    const badge = document.createElement('div');
    badge.id = 'dmpay-version-badge';
    badge.textContent = current;
    badge.style.cssText = 'position:fixed;bottom:8px;right:10px;font:10px/1 monospace;padding:3px 7px;border-radius:4px;z-index:9999;pointer-events:none;user-select:none';
    function applyTheme() {
      const dark = localStorage.getItem('dmpay-theme') === 'dark' || document.documentElement.getAttribute('data-theme') === 'dark';
      badge.style.background = dark ? 'rgba(17,20,24,.85)' : 'rgba(240,242,245,.9)';
      badge.style.color = dark ? '#9CA3AF' : '#6B7280';
      badge.style.border = dark ? '1px solid rgba(255,255,255,.1)' : '1px solid rgba(0,0,0,.12)';
    }
    applyTheme();
    new MutationObserver(applyTheme).observe(document.documentElement, { attributes:true, attributeFilter:['data-theme'] });
    document.body.appendChild(badge);
  }

  function activeBuild() {
    const controller = serviceWorkers?.controller;
    if (!controller) return Promise.resolve(null);
    return new Promise(resolve => {
      const channel = new MessageChannel();
      const finish = value => {
        clearTimeout(timeout);
        channel.port1.close();
        resolve(value);
      };
      const timeout = setTimeout(() => finish(null), 1200);
      channel.port1.onmessage = event => finish(event.data);
      controller.postMessage({ type:'DMPAY_BUILD' }, [channel.port2]);
    });
  }

  async function offerMobileUpdate() {
    const version = pending;
    const panel = document.getElementById('mobileUpdate');
    if (!version || !panel || !navigator.onLine) return;
    if (serviceWorkers && await activeBuild() !== version) return;
    if (pending !== version || !navigator.onLine) return;
    panel.hidden = false;
    document.getElementById('mobileUpdateButton').onclick = () => {
      if (navigator.onLine) location.reload();
    };
  }

  function offerDesktopUpdate(version) {
    if (reloadScheduled || sessionStorage.getItem('dmpay-reload-build') === version) return;
    reloadScheduled = true;
    const toast = document.createElement('div');
    toast.textContent = 'Nova versão · atualizando…';
    toast.style.cssText = 'position:fixed;bottom:50px;right:10px;background:#2563EB;color:#fff;padding:10px 14px;border-radius:10px;font:12px system-ui;z-index:999999';
    document.body.appendChild(toast);
    setTimeout(() => {
      if (navigator.onLine) {
        sessionStorage.setItem('dmpay-reload-build', version);
        location.reload();
      } else {
        toast.remove();
        reloadScheduled = false;
      }
    }, 1800);
  }

  async function checkUpdate() {
    if (checking || reloadScheduled || !navigator.onLine) return;
    checking = true;
    try {
      const response = await fetch('dmpay-version.js?_=' + Date.now(), { cache:'no-store' });
      if (!response.ok) return;
      const match = (await response.text()).match(/DMPAY_VERSION\s*=\s*['"](v\d{8})['"]/);
      if (!match || match[1] === current) return;
      pending = match[1];
      if (isMobile) {
        const registration = await serviceWorkers?.getRegistration();
        if (registration) await registration.update().catch(() => {});
        await offerMobileUpdate();
      } else if (!location.pathname.endsWith('/login.html')) {
        offerDesktopUpdate(pending);
      }
    } catch (_) {
      // Continue usando a versão aberta se a rede ainda não respondeu.
    } finally {
      checking = false;
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', showBuild, { once:true });
  else showBuild();
  if (isMobile) serviceWorkers?.addEventListener('controllerchange', offerMobileUpdate);
  window.addEventListener('offline', () => {
    const panel = document.getElementById('mobileUpdate');
    if (panel) panel.hidden = true;
  });
  window.addEventListener('online', checkUpdate);
  setInterval(checkUpdate, 60000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') checkUpdate();
  });
  setTimeout(checkUpdate, 5000);
})();
