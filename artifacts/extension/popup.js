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

  // Show email
  const email = user.email || '';
  document.getElementById('userEmailDisplay').textContent = email;

  // Show email verification banner if needed
  const verifyBanner = document.getElementById('verifyBanner');
  const emailVerified = user.emailVerified !== false; // treat missing as verified
  verifyBanner.classList.toggle('hidden', emailVerified);

  const isPaid = user.subscriptionStatus === 'active';
  const subBadge = document.getElementById('subBadge');
  subBadge.classList.toggle('hidden', !isPaid);
  if (isPaid) {
    const exp = user.subscriptionExpiresAt;
    if (exp) {
      const expires = new Date(exp);
      const today = new Date();
      today.setHours(0, 0, 0, 0);
      expires.setHours(0, 0, 0, 0);
      const daysLeft = Math.ceil((expires.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
      const dateLabel = new Date(exp).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
      let daysText = '';
      if (daysLeft > 0) {
        const form = daysLeft === 1 ? 'день' : daysLeft >= 2 && daysLeft <= 4 ? 'дня' : 'дней';
        daysText = ` — ещё ${daysLeft} ${form}`;
      } else if (daysLeft === 0) {
        daysText = ' — истекает сегодня';
      }
      subBadge.textContent = `до ${dateLabel}${daysText}`;
    } else {
      subBadge.textContent = 'Подписка активна';
    }
  }

  const used = quota?.translationsUsed ?? user.translationsUsed ?? 0;
  const limit = quota?.translationsLimit ?? user.translationsLimit ?? FREE_TRANSLATIONS_LIMIT;
  const remaining = Math.max(0, limit - used);
  const pct = Math.min(100, (used / limit) * 100);

  if (isPaid) {
    document.getElementById('quotaBig').textContent = '∞';
    document.getElementById('quotaLabel').textContent = 'Безлимитно';
  } else {
    document.getElementById('quotaBig').textContent = remaining;
    document.getElementById('quotaLabel').textContent = `из ${limit} бесплатных переводов осталось`;
    document.getElementById('quotaUsedLabel').textContent = 'Использовано';
    document.getElementById('quotaCount').textContent = `${used} / ${limit}`;
  }

  const barWrap = document.querySelector('.quota-bar-wrap');
  barWrap.classList.toggle('hidden', isPaid);

  if (!isPaid) {
    const fill = document.getElementById('quotaFill');
    fill.style.width = `${pct}%`;
    fill.classList.toggle('warning', pct >= 80);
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

// ── Resend verification ───────────────────────────────────────────────────

document.getElementById('btnResend').addEventListener('click', async () => {
  const btn = document.getElementById('btnResend');
  const status = document.getElementById('resendStatus');
  btn.disabled = true;
  btn.textContent = 'Отправляем...';
  status.textContent = '';
  const result = await chrome.runtime.sendMessage({ action: 'resendVerification' });
  if (result.success) {
    btn.textContent = 'Отправлено';
    status.style.color = '#4ade80';
    status.textContent = 'Письмо отправлено — проверьте почту';
  } else {
    btn.disabled = false;
    btn.textContent = 'Отправить письмо повторно';
    status.style.color = '#f87171';
    if (result.error === 'network_error') {
      status.textContent = 'Нет соединения';
    } else if (result.error && result.error !== 'server_error') {
      status.textContent = result.error;
    } else {
      status.textContent = 'Ошибка отправки';
    }
  }
});

// ── Login form ────────────────────────────────────────────────────────────

document.getElementById('loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const btn = document.getElementById('btnLogin');
  const errorEl = document.getElementById('loginError');
  const email = document.getElementById('loginEmail').value.trim();
  const password = document.getElementById('loginPassword').value;

  errorEl.textContent = '';
  btn.disabled = true;
  btn.textContent = 'Входим...';

  const result = await chrome.runtime.sendMessage({ action: 'login', email, password });

  if (result.success) {
    const [fresh, quota] = await Promise.all([
      chrome.runtime.sendMessage({ action: 'fetchMe' }),
      chrome.runtime.sendMessage({ action: 'getQuota' }),
    ]);
    renderLoggedIn(fresh.user || result.user, quota);
  } else {
    const msg = result.error === 'Неверный email или пароль'
      ? 'Неверный email или пароль'
      : (result.error || 'Ошибка входа');
    errorEl.textContent = msg;
    btn.disabled = false;
    btn.textContent = 'Войти';
  }
});

document.getElementById('btnRegister').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: 'https://zipromt.ru/register' });
  window.close();
});

// ── Logout ────────────────────────────────────────────────────────────────

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ action: 'logout' });
  renderLoggedOut();
});

// ── Mode selector ─────────────────────────────────────────────────────────

const MODE_HINTS = {
  fast:  'Быстрая очистка: убирает слова-паразиты и лишние пробелы. Без AI.',
  smart: 'Умный режим: AI-оптимизация длинных промтов (>100 слов), короткие — через Fast.',
  max:   'Максимум: DeepSeek глубоко оптимизирует и переводит любой промт.',
};

chrome.storage.local.get(['pt_optimize_mode'], (d) => {
  const saved = d.pt_optimize_mode || 'fast';
  document.querySelectorAll('.mode-tab').forEach((t) => {
    t.classList.toggle('active', t.dataset.mode === saved);
  });
  document.getElementById('modeHint').textContent = MODE_HINTS[saved] || MODE_HINTS.fast;
});

document.querySelectorAll('.mode-tab').forEach((tab) => {
  tab.addEventListener('click', () => {
    const mode = tab.dataset.mode;
    document.querySelectorAll('.mode-tab').forEach((t) => t.classList.remove('active'));
    tab.classList.add('active');
    document.getElementById('modeHint').textContent = MODE_HINTS[mode] || '';
    chrome.storage.local.set({ pt_optimize_mode: mode });
  });
});

// ── Settings link ─────────────────────────────────────────────────────────

document.getElementById('openOptions').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});
