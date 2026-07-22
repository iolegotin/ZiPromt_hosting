const FREE_DAILY_LIMIT = 10;
const GRACE_MS = 5 * 60 * 1000; // 5-minute grace period after expiry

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

  // Email
  document.getElementById('userEmailDisplay').textContent = user.email || '';

  // Email verification banner
  const emailVerified = user.emailVerified !== false;
  document.getElementById('verifyBanner').classList.toggle('hidden', emailVerified);

  // Tier: isPro = active subscription OR active trial, with 5-minute grace period
  const now = new Date();
  const expiryWithGrace = (expiresAt) =>
    new Date(new Date(expiresAt).getTime() + GRACE_MS) > now;
  const isActiveSub = user.subscriptionStatus === 'active' &&
    (!user.subscriptionExpiresAt || expiryWithGrace(user.subscriptionExpiresAt));
  const isActiveTrial = user.subscriptionStatus === 'trial' &&
    user.subscriptionExpiresAt && expiryWithGrace(user.subscriptionExpiresAt);
  const isPro = isActiveSub || isActiveTrial;

  // If we're inside the grace window (already expired but grace not yet over),
  // schedule a re-sync once the grace period ends so the UI updates automatically.
  if (isPro && user.subscriptionExpiresAt) {
    const expiry = new Date(user.subscriptionExpiresAt);
    if (expiry <= now) {
      const msUntilGraceEnd = expiry.getTime() + GRACE_MS - now.getTime();
      setTimeout(async () => {
        try {
          const [fresh, quota] = await Promise.all([
            chrome.runtime.sendMessage({ action: 'fetchMe' }),
            chrome.runtime.sendMessage({ action: 'getQuota' }),
          ]);
          renderLoggedIn(fresh.user || user, quota);
        } catch { /* popup may have closed — safe to ignore */ }
      }, msUntilGraceEnd);
    }
  }

  // Subscription badge
  const subBadge = document.getElementById('subBadge');
  subBadge.classList.toggle('hidden', !isPro);
  if (isPro && user.subscriptionExpiresAt) {
    const expires = new Date(user.subscriptionExpiresAt);
    const daysLeft = Math.max(0, Math.ceil((expires.getTime() - now.getTime()) / (1000 * 60 * 60 * 24)));
    const dateLabel = expires.toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: '2-digit' });
    const form = daysLeft === 1 ? 'день' : daysLeft >= 2 && daysLeft <= 4 ? 'дня' : 'дней';
    const prefix = isActiveTrial ? 'Пробный период' : 'Pro';
    subBadge.textContent = daysLeft > 0
      ? `${prefix}: до ${dateLabel} — ещё ${daysLeft} ${form}`
      : `${prefix}: истекает сегодня`;
  } else if (isPro) {
    subBadge.textContent = 'Pro активен';
  }

  // Quota display
  if (isPro) {
    document.getElementById('quotaBig').textContent = '∞';
    document.getElementById('quotaLabel').textContent = 'Переводов без ограничений';
    document.querySelector('.quota-bar-wrap').classList.add('hidden');
  } else {
    const dailyUsed = quota?.dailyTranslationsUsed ?? user.dailyTranslationsUsed ?? 0;
    const dailyRemaining = Math.max(0, FREE_DAILY_LIMIT - dailyUsed);
    const pct = Math.min(100, (dailyUsed / FREE_DAILY_LIMIT) * 100);

    document.getElementById('quotaBig').textContent = dailyRemaining;
    document.getElementById('quotaLabel').textContent = `из ${FREE_DAILY_LIMIT} переводов сегодня осталось`;
    document.getElementById('quotaUsedLabel').textContent = 'Сегодня';
    document.getElementById('quotaCount').textContent = `${dailyUsed} / ${FREE_DAILY_LIMIT}`;

    const barWrap = document.querySelector('.quota-bar-wrap');
    barWrap.classList.remove('hidden');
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

document.getElementById('btnForgotPassword').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: 'https://zipromt.ru/forgot-password' });
  window.close();
});

// ── Logout ────────────────────────────────────────────────────────────────

document.getElementById('logoutBtn').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ action: 'logout' });
  renderLoggedOut();
});


// ── Settings link ─────────────────────────────────────────────────────────

document.getElementById('openOptions').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
});


// ── Privacy policy link ───────────────────────────────────────────────────

document.getElementById('privacyLinkPopup').addEventListener('click', (e) => {
  e.preventDefault();
  chrome.tabs.create({ url: 'https://zipromt.ru/privacy' });
  window.close();
});
