const FREE_TRANSLATIONS_LIMIT = 150;

const DEFAULT_SETTINGS = {
  shortcutKey: 'Enter',
  shortcutCtrl: true,
  shortcutShift: false,
  shortcutAlt: false,
  enabled: true,
};

// ── Auth state rendering ──────────────────────────────────────────────────

function renderLoggedIn(user, quota) {
  document.getElementById('authLoading').classList.add('hidden');
  document.getElementById('authLoggedOut').classList.add('hidden');
  document.getElementById('authLoggedIn').classList.remove('hidden');

  const name = user.firstName || user.email.split('@')[0];
  document.getElementById('userInitial').textContent = name[0].toUpperCase();
  document.getElementById('userName').textContent = name;
  document.getElementById('userEmail').textContent = user.email;

  const isPaid = user.subscriptionStatus === 'active';
  const subBadge = document.getElementById('subBadge');
  subBadge.classList.toggle('hidden', !isPaid);

  if (quota) {
    const used = quota.translationsUsed ?? user.translationsUsed ?? 0;
    const limit = quota.translationsLimit ?? user.translationsLimit ?? FREE_TRANSLATIONS_LIMIT;
    const remaining = Math.max(0, limit - used);
    const pct = Math.min(100, (used / limit) * 100);

    document.getElementById('quotaLabel').textContent = isPaid
      ? 'Подписка активна'
      : `Осталось ${remaining} из ${limit}`;
    document.getElementById('quotaCount').textContent = isPaid
      ? 'Без ограничений'
      : `${used} / ${limit}`;
    const fill = document.getElementById('quotaFill');
    fill.style.width = `${pct}%`;
    fill.classList.toggle('warning', pct >= 80 && !isPaid);
  }
}

function renderLoggedOut() {
  document.getElementById('authLoading').classList.add('hidden');
  document.getElementById('authLoggedIn').classList.add('hidden');
  document.getElementById('authLoggedOut').classList.remove('hidden');
}

// ── Init ──────────────────────────────────────────────────────────────────

async function init() {
  // Load auth state
  const { isAuthenticated, user } = await chrome.runtime.sendMessage({ action: 'getAuthState' });

  if (isAuthenticated && user) {
    // Refresh user data from server — fetch both in parallel
    const [fresh, quota] = await Promise.all([
      chrome.runtime.sendMessage({ action: 'fetchMe' }),
      chrome.runtime.sendMessage({ action: 'getQuota' }),
    ]);
    renderLoggedIn(fresh.user || user, quota);
  } else {
    renderLoggedOut();
  }

  // Shortcut display
  chrome.storage.sync.get(DEFAULT_SETTINGS, (settings) => {
    const toggle = document.getElementById('enabledToggle');
    const statusDot = document.getElementById('statusDot');
    const statusText = document.getElementById('statusText');

    toggle.checked = settings.enabled;
    statusDot.className = 'status-dot' + (settings.enabled ? '' : ' off');
    statusText.textContent = settings.enabled ? 'Включено' : 'Выключено';

    const parts = [];
    if (settings.shortcutCtrl) parts.push('Ctrl');
    if (settings.shortcutAlt) parts.push('Alt');
    if (settings.shortcutShift) parts.push('Shift');
    parts.push(settings.shortcutKey === ' ' ? 'Space' : settings.shortcutKey);

    document.getElementById('shortcutDisplay').innerHTML = parts
      .map((p, i) =>
        i < parts.length - 1
          ? `<span class="key">${p}</span><span style="color:#4a4a6a;font-size:10px">+</span>`
          : `<span class="key">${p}</span>`
      )
      .join('');

    toggle.addEventListener('change', () => {
      const enabled = toggle.checked;
      statusDot.className = 'status-dot' + (enabled ? '' : ' off');
      statusText.textContent = enabled ? 'Включено' : 'Выключено';
      chrome.storage.sync.set({ enabled });
    });
  });
}

init();

// ── Login form ────────────────────────────────────────────────────────────

document.getElementById('loginBtn').addEventListener('click', async () => {
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;
  const errorEl = document.getElementById('loginError');
  const btn = document.getElementById('loginBtn');

  if (!email || !password) {
    errorEl.textContent = 'Введите email и пароль';
    return;
  }

  btn.disabled = true;
  btn.textContent = 'Входим...';
  errorEl.textContent = '';

  const result = await chrome.runtime.sendMessage({ action: 'login', email, password });

  if (result.success) {
    const quota = await chrome.runtime.sendMessage({ action: 'getQuota' });
    renderLoggedIn(result.user, quota);
  } else {
    errorEl.textContent = result.error || 'Неверный email или пароль';
    btn.disabled = false;
    btn.textContent = 'Войти';
  }
});

document.getElementById('loginPassword').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') document.getElementById('loginBtn').click();
});

document.getElementById('registerLink').addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'openOptions' });
  window.close();
});

// ── Logout ────────────────────────────────────────────────────────────────

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ action: 'logout' });
  document.getElementById('loginEmail').value = '';
  document.getElementById('loginPassword').value = '';
  document.getElementById('loginError').textContent = '';
  renderLoggedOut();
});

// ── Settings link ─────────────────────────────────────────────────────────

document.getElementById('openOptions').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});
