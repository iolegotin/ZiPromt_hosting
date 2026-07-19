const FREE_DAILY_LIMIT = 10;

chrome.runtime.sendMessage({ action: 'getAuthState' }, ({ isAuthenticated, user }) => {
  chrome.runtime.sendMessage({ action: 'getQuota' }, (quota) => {
    const badge = document.getElementById('trialBadge');
    const countEl = document.getElementById('trialCount');
    const labelEl = document.getElementById('trialLabel');
    const continueBtn = document.getElementById('continueBtn');

    let dailyUsed = 0;
    if (quota) {
      dailyUsed = quota.dailyTranslationsUsed ?? user?.dailyTranslationsUsed ?? 0;
    } else if (user) {
      dailyUsed = user.dailyTranslationsUsed ?? 0;
    }

    const remaining = Math.max(0, FREE_DAILY_LIMIT - dailyUsed);
    const expired = dailyUsed >= FREE_DAILY_LIMIT;
    const isPaid = user?.subscriptionStatus === 'active' || user?.subscriptionStatus === 'trial';

    if (isPaid) {
      badge.style.borderColor = '#1a4a2a';
      badge.style.background = '#0d2a1a';
      countEl.style.color = '#4ade80';
      countEl.textContent = '';
      const txt = document.createElement('div');
      txt.className = 'expired-text';
      txt.style.color = '#4ade80';
      txt.textContent = 'Подписка активна';
      badge.appendChild(txt);
      labelEl.style.display = 'none';
    } else if (expired) {
      badge.classList.add('expired');
      countEl.style.display = 'none';
      labelEl.style.display = 'none';
      const txt = document.createElement('div');
      txt.className = 'expired-text';
      txt.textContent = 'Дневной лимит исчерпан';
      badge.appendChild(txt);
      continueBtn.style.display = 'none';
    } else {
      countEl.textContent = remaining;
      countEl.style.color = '#6366f1';
      labelEl.textContent = 'из ' + FREE_DAILY_LIMIT + ' переводов осталось';
      continueBtn.textContent = `Продолжить (${remaining}/${FREE_DAILY_LIMIT})`;
    }

    continueBtn.addEventListener('click', () => window.close());
  });
});

document.getElementById('dashboardBtn').addEventListener('click', () => {
  chrome.runtime.sendMessage({ action: 'openDashboard' });
  window.close();
});

document.getElementById('optionsBtn').addEventListener('click', () => {
  chrome.runtime.openOptionsPage();
  window.close();
});
