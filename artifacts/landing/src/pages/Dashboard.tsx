import { useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { apiFetch } from "@/lib/api";
import { Zap, LogOut, CheckCircle, ShieldCheck, MailWarning, RefreshCw, MessageCircle, Tag, TrendingUp, KeyRound, ChevronDown, BookOpen, Plus, Trash2, Pencil, X } from "lucide-react";

const DAILY_LIMIT = 10;

// Token density estimates (GPT cl100k_base tokeniser)
const CHARS_PER_TOKEN_RU = 2; // Cyrillic: ~2 chars / token
const CHARS_PER_TOKEN_EN = 4; // Latin:    ~4 chars / token

interface TokenStats {
  totalCharsInput: number;
  totalCharsOutput: number;
  totalTranslations: number;
}

function formatTokenCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000)     return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

export default function Dashboard() {
  const { user, isLoading, isAuthenticated, logout, refetch } = useAuth();
  const [, setLocation] = useLocation();
  const [resendStatus, setResendStatus] = useState<"idle" | "sending" | "sent" | "error">("idle");
  const [tokenStats, setTokenStats] = useState<TokenStats | null>(null);
  const [payingPlan, setPayingPlan] = useState<"monthly" | "annual" | null>(null);
  const [payError, setPayError] = useState("");
  const [payUnavailable, setPayUnavailable] = useState(false);
  const [autoRenew, setAutoRenew] = useState(false);
  const [togglingAutoRenew, setTogglingAutoRenew] = useState(false);
  const [priceMonthly, setPriceMonthly] = useState("290");
  const [priceAnnual, setPriceAnnual] = useState("2900");
  const [pricePerMonthAnnual, setPricePerMonthAnnual] = useState("241");
  const [origPriceMonthly, setOrigPriceMonthly] = useState("290");
  const [origPriceAnnual, setOrigPriceAnnual] = useState("2900");
  const [promoInput, setPromoInput] = useState("");
  const [promoApplying, setPromoApplying] = useState(false);
  const [promoError, setPromoError] = useState("");
  const [promoSuccess, setPromoSuccess] = useState("");
  const [promoDiscountPrice, setPromoDiscountPrice] = useState<string | null>(null);
  // Promo price from a recently completed payment — read from sessionStorage once on mount.
  const [paidPromoPrice, setPaidPromoPrice] = useState<string | null>(() => {
    const v = sessionStorage.getItem("pendingPromoDiscountPrice");
    return v;
  });

  // Password change
  const [pwOpen, setPwOpen] = useState(false);
  const [pwCurrent, setPwCurrent] = useState("");
  const [pwNew, setPwNew] = useState("");
  const [pwConfirm, setPwConfirm] = useState("");
  const [pwLoading, setPwLoading] = useState(false);
  const [pwError, setPwError] = useState("");
  const [pwSuccess, setPwSuccess] = useState(false);

  // Snippets (custom instructions)
  interface Snippet { id: string; name: string; text: string; enabled: boolean; }
  const [snipsOpen, setSnipsOpen] = useState(false);
  const [snippets, setSnippets] = useState<Snippet[]>([]);
  const [snipsLoading, setSnipsLoading] = useState(false);
  const [snipsSaving, setSnipsSaving] = useState(false);
  const [snipsError, setSnipsError] = useState("");
  const [newSnipName, setNewSnipName] = useState("");
  const [newSnipText, setNewSnipText] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState("");
  const [editText, setEditText] = useState("");

  useEffect(() => {
    if (user) setAutoRenew(user.autoRenew ?? false);
  }, [user]);

  useEffect(() => {
    if (!snipsOpen || !user) return;
    setSnipsLoading(true);
    apiFetch("/user/snippets")
      .then(r => r.json())
      .then(d => { if (Array.isArray(d.snippets)) setSnippets(d.snippets); })
      .catch(() => {})
      .finally(() => setSnipsLoading(false));
  }, [snipsOpen, user]);

  async function saveSnippets(next: Snippet[]) {
    setSnipsSaving(true);
    setSnipsError("");
    try {
      const res = await apiFetch("/user/snippets", {
        method: "PUT",
        body: JSON.stringify({ snippets: next }),
      });
      if (!res.ok) { setSnipsError("Не удалось сохранить. Попробуйте ещё раз."); return false; }
      setSnippets(next);
      return true;
    } catch {
      setSnipsError("Ошибка соединения.");
      return false;
    } finally {
      setSnipsSaving(false);
    }
  }

  async function handleSnipToggle(id: string) {
    const next = snippets.map(s => s.id === id ? { ...s, enabled: !s.enabled } : s);
    await saveSnippets(next);
  }

  async function handleSnipDelete(id: string) {
    const next = snippets.filter(s => s.id !== id);
    await saveSnippets(next);
  }

  async function handleSnipAdd() {
    const name = newSnipName.trim();
    const text = newSnipText.trim();
    if (!name || !text) return;
    const next = [...snippets, { id: `${Date.now()}`, name, text, enabled: true }];
    const ok = await saveSnippets(next);
    if (ok) { setNewSnipName(""); setNewSnipText(""); }
  }

  function startEdit(s: Snippet) { setEditingId(s.id); setEditName(s.name); setEditText(s.text); }

  async function handleSnipSaveEdit() {
    if (!editingId) return;
    const name = editName.trim();
    const text = editText.trim();
    if (!name || !text) return;
    const next = snippets.map(s => s.id === editingId ? { ...s, name, text } : s);
    const ok = await saveSnippets(next);
    if (ok) setEditingId(null);
  }

  // Refresh user state when trial/subscription expiry is detected mid-session.
  // A 5-minute grace period prevents an instant "Free" flicker at the exact
  // moment the client clock crosses subscriptionExpiresAt; after the grace
  // period we re-fetch so the UI reflects the real server state.
  useEffect(() => {
    if (!user?.subscriptionExpiresAt) return;
    const GRACE_MS = 5 * 60 * 1000;
    const expiresAt = new Date(user.subscriptionExpiresAt).getTime();
    const msUntilRefetch = expiresAt + GRACE_MS - Date.now();
    if (msUntilRefetch <= 0) return; // already past grace window; server state is source of truth
    const timer = setTimeout(() => {
      refetch();
    }, msUntilRefetch);
    return () => clearTimeout(timer);
  }, [user?.subscriptionExpiresAt, refetch]);

  useEffect(() => {
    if (!user) return;
    apiFetch("/stats/tokens")
      .then((r) => r.ok ? r.json() : null)
      .then((d) => { if (d) setTokenStats(d); })
      .catch(() => {});
  }, [user]);

  useEffect(() => {
    apiFetch("/settings/public")
      .then((r) => r.json())
      .then((d) => {
        if (d.subscriptionPriceRub) { setPriceMonthly(d.subscriptionPriceRub); setOrigPriceMonthly(d.subscriptionPriceRub); }
        if (d.subscriptionPriceAnnualRub) { setPriceAnnual(d.subscriptionPriceAnnualRub); setOrigPriceAnnual(d.subscriptionPriceAnnualRub); }
        if (d.subscriptionPricePerMonthAnnualRub) setPricePerMonthAnnual(d.subscriptionPricePerMonthAnnualRub);
      })
      .catch(() => {});
  }, []);

  async function handleResendVerification() {
    setResendStatus("sending");
    try {
      const res = await apiFetch("/auth/resend-verification", { method: "POST" });
      setResendStatus(res.ok ? "sent" : "error");
    } catch {
      setResendStatus("error");
    }
  }

  async function handleApplyPromo() {
    const code = promoInput.trim();
    if (!code) return;
    setPromoApplying(true);
    setPromoError("");
    setPromoSuccess("");
    try {
      const res = await apiFetch("/promo/apply", {
        method: "POST",
        body: JSON.stringify({ code }),
      });
      const data = await res.json();
      if (!res.ok) {
        setPromoError(data.error ?? "Ошибка применения кода");
        return;
      }
      // Grant-type code: subscription activated immediately — refresh user state
      if (data.granted) {
        const months: number = data.grantMonths;
        const label =
          months === -1 ? "Подписка на 1 неделю активирована" :
          months === 0  ? "Бессрочная подписка активирована" :
          months === 1  ? "Подписка на 1 месяц активирована" :
          `Подписка на ${months} месяца активирована`;
        setPromoSuccess(label);
        setPromoInput("");
        refetch();
        return;
      }
      setPromoDiscountPrice(String(data.discountPriceRub));
      setPromoSuccess(`Промо-код применён — цена ${data.discountPriceRub} ₽/мес`);
      setPriceMonthly(String(data.discountPriceRub));
    } catch {
      setPromoError("Ошибка соединения. Попробуйте позже.");
    } finally {
      setPromoApplying(false);
    }
  }

  async function handleClearPromo() {
    setPromoDiscountPrice(null);
    setPromoSuccess("");
    setPromoInput("");
    setPromoError("");
    apiFetch("/promo/apply", { method: "DELETE" }).catch(() => {});
    // Restore original price
    apiFetch("/settings/public")
      .then((r) => r.json())
      .then((d) => { if (d.subscriptionPriceRub) setPriceMonthly(d.subscriptionPriceRub); })
      .catch(() => {});
  }

  async function handlePay(plan: "monthly" | "annual") {
    setPayingPlan(plan);
    setPayError("");
    try {
      const base = window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, "");
      const res = await apiFetch("/payments/init", {
        method: "POST",
        body: JSON.stringify({
          plan,
          successUrl: `${base}/payment/success`,
          failUrl: `${base}/payment/fail`,
        }),
      });
      if (res.status === 503) {
        setPayUnavailable(true);
        setPayingPlan(null);
        return;
      }
      const data = await res.json();
      if (!res.ok) {
        setPayError(data.error ?? "Ошибка инициализации платежа");
        setPayingPlan(null);
        return;
      }
      // Store predicted expiry so PaymentSuccess can show the correct date immediately,
      // before the webhook arrives and /auth/me returns the updated subscription.
      if (data.predictedExpiresAt) {
        sessionStorage.setItem("pendingSubscriptionExpiresAt", data.predictedExpiresAt);
      }
      // Store the promo price so PaymentSuccess and Dashboard can remind the user
      // of the discounted amount they paid.
      if (plan === "monthly" && promoDiscountPrice) {
        sessionStorage.setItem("pendingPromoDiscountPrice", promoDiscountPrice);
      } else {
        sessionStorage.removeItem("pendingPromoDiscountPrice");
      }
      window.location.href = data.paymentUrl;
    } catch {
      setPayError("Ошибка соединения. Попробуйте позже.");
      setPayingPlan(null);
    }
  }

  // Clear the promo price banner key from sessionStorage only after the banner has
  // actually been shown — i.e., once subscription is confirmed active. If the user
  // reaches Dashboard before the webhook fires (delayed activation), we leave the
  // key in place so it appears as soon as the subscription status updates.
  useEffect(() => {
    if (!paidPromoPrice || !user) return;
    const GRACE_MS = 5 * 60 * 1000;
    const gracedNow = new Date(Date.now() - GRACE_MS);
    const currentlyActive =
      user.subscriptionStatus === "active" &&
      (!user.subscriptionExpiresAt || new Date(user.subscriptionExpiresAt) > gracedNow);
    if (currentlyActive) {
      sessionStorage.removeItem("pendingPromoDiscountPrice");
    }
  }, [paidPromoPrice, user]);

  useEffect(() => {
    if (!isLoading && !isAuthenticated) {
      setLocation("/login");
    }
  }, [isLoading, isAuthenticated, setLocation]);

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!user) return null;

  const now = new Date();
  // Add a 5-minute client-side grace period so the UI does not flicker to
  // "Free" at the exact millisecond the clock crosses subscriptionExpiresAt.
  // The useEffect above schedules a refetch() after the grace window ends, so
  // the UI will catch up to real server state shortly after.
  const GRACE_MS = 5 * 60 * 1000;
  const gracedNow = new Date(now.getTime() - GRACE_MS);
  const isActiveSub =
    user.subscriptionStatus === "active" &&
    (!user.subscriptionExpiresAt || new Date(user.subscriptionExpiresAt) > gracedNow);
  const isActiveTrial =
    user.subscriptionStatus === "trial" &&
    !!user.subscriptionExpiresAt &&
    new Date(user.subscriptionExpiresAt) > gracedNow;
  const isPro = isActiveSub || isActiveTrial;
  const isExpiredTrial =
    user.trialUsed &&
    !isPro &&
    user.subscriptionStatus !== "active";

  const dailyUsed = user.dailyTranslationsUsed ?? 0;
  const dailyRemaining = Math.max(0, DAILY_LIMIT - dailyUsed);
  const dailyPercent = Math.min((dailyUsed / DAILY_LIMIT) * 100, 100);

  async function toggleAutoRenew(value: boolean) {
    setTogglingAutoRenew(true);
    try {
      const res = await apiFetch("/auth/auto-renew", {
        method: "PATCH",
        body: JSON.stringify({ autoRenew: value }),
      });
      if (res.ok) setAutoRenew(value);
    } finally {
      setTogglingAutoRenew(false);
    }
  }

  function handleLogout() {
    logout();
    setLocation("/");
  }

  async function handleChangePassword(e: React.FormEvent) {
    e.preventDefault();
    setPwError("");
    if (pwNew.length < 8) { setPwError("Новый пароль должен быть не менее 8 символов"); return; }
    if (pwNew !== pwConfirm) { setPwError("Пароли не совпадают"); return; }
    setPwLoading(true);
    try {
      const res = await apiFetch("/auth/change-password", {
        method: "POST",
        body: JSON.stringify({ currentPassword: pwCurrent, newPassword: pwNew }),
      });
      const data = await res.json();
      if (!res.ok) { setPwError(data.error ?? "Ошибка смены пароля"); return; }
      setPwSuccess(true);
      setPwCurrent(""); setPwNew(""); setPwConfirm("");
      setTimeout(() => { setPwSuccess(false); setPwOpen(false); }, 3000);
    } catch {
      setPwError("Ошибка соединения. Попробуйте позже.");
    } finally {
      setPwLoading(false);
    }
  }

  // Trial days remaining
  let trialDaysLeft = 0;
  if (isActiveTrial && user.subscriptionExpiresAt) {
    const msLeft = new Date(user.subscriptionExpiresAt).getTime() - now.getTime();
    trialDaysLeft = Math.max(0, Math.ceil(msLeft / (1000 * 60 * 60 * 24)));
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      {/* Nav */}
      <nav className="border-b border-white/5 px-6 py-4">
        <div className="max-w-3xl mx-auto flex items-center justify-between">
          <a href="/" className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center">
              <Zap className="w-3.5 h-3.5 text-primary" />
            </div>
            <span className="font-bold tracking-tight">ZiPromt</span>
          </a>
          <div className="flex items-center gap-4">
            <a
              href="https://t.me/zipromt?direct"
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              <MessageCircle className="w-4 h-4" />
              Поддержка
            </a>
            <button
              onClick={handleLogout}
              className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
            >
              <LogOut className="w-4 h-4" />
              Выйти
            </button>
          </div>
        </div>
      </nav>

      <main className="max-w-3xl mx-auto px-6 py-10 space-y-6">
        <div>
          <h1 className="text-2xl font-bold">
            {user.firstName ? `Привет, ${user.firstName}` : "Личный кабинет"}
          </h1>
          <p className="text-muted-foreground text-sm mt-1">{user.email}</p>
        </div>

        {/* Promo-price success banner — shown once after a promo-code payment */}
        {paidPromoPrice && isActiveSub && (
          <div className="flex items-start gap-3 bg-emerald-500/5 border border-emerald-500/20 rounded-2xl p-5">
            <CheckCircle className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-sm text-emerald-300 mb-0.5">Промо-цена применена</div>
              <div className="text-xs text-muted-foreground">
                Подписка оформлена по цене{" "}
                <span className="text-foreground font-medium">{paidPromoPrice} ₽</span> вместо обычной.
              </div>
            </div>
            <button
              onClick={() => {
                sessionStorage.removeItem("pendingPromoDiscountPrice");
                setPaidPromoPrice(null);
              }}
              className="text-muted-foreground hover:text-foreground transition-colors text-lg leading-none mt-0.5"
              aria-label="Закрыть"
            >
              ×
            </button>
          </div>
        )}

        {/* Email verification banner */}
        {!user.emailVerified && (
          <div className="flex items-start gap-3 bg-yellow-400/5 border border-yellow-400/20 rounded-2xl p-5">
            <MailWarning className="w-5 h-5 text-yellow-400 shrink-0 mt-0.5" />
            <div className="flex-1 min-w-0">
              <div className="font-semibold text-sm text-yellow-300 mb-1">Подтвердите email</div>
              <div className="text-xs text-muted-foreground mb-3">
                Мы отправили письмо на <span className="text-foreground font-medium">{user.email}</span>. Перейдите по ссылке в письме, чтобы активировать переводы.
              </div>
              {resendStatus === "sent" ? (
                <span className="text-xs text-green-400">Письмо отправлено — проверьте почту</span>
              ) : resendStatus === "error" ? (
                <span className="text-xs text-red-400">Не удалось отправить. Попробуйте позже.</span>
              ) : (
                <button
                  onClick={handleResendVerification}
                  disabled={resendStatus === "sending"}
                  className="text-xs text-yellow-400 hover:text-yellow-300 transition-colors disabled:opacity-50"
                >
                  {resendStatus === "sending" ? "Отправляем..." : "Отправить письмо повторно"}
                </button>
              )}
            </div>
          </div>
        )}

        {/* Tier + quota card */}
        <div className="bg-card border border-white/5 rounded-2xl p-6 space-y-5">
          {/* Tier label */}
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">Тариф</h2>
            {isPro && (
              <span className="text-xs font-medium px-2.5 py-1 rounded-full bg-primary/10 text-primary border border-primary/20">
                Pro активен
              </span>
            )}
          </div>

          {/* Slider */}
          <div
            className="flex rounded-full p-1 gap-1"
            style={{ background: "#1a1a2e", pointerEvents: "none", userSelect: "none" }}
          >
            <div
              className="flex-1 py-2 rounded-full text-center text-sm font-bold transition-all"
              style={
                !isPro
                  ? { background: "linear-gradient(135deg,#6366f1,#8b5cf6)", color: "white" }
                  : { color: "#4a4a6a" }
              }
            >
              Free
            </div>
            <div
              className="flex-1 py-2 rounded-full text-center text-sm font-bold transition-all"
              style={
                isPro
                  ? { background: "linear-gradient(135deg,#6366f1,#8b5cf6)", color: "white" }
                  : { color: "#4a4a6a" }
              }
            >
              Pro
            </div>
          </div>

          {/* Tier description */}
          {!isPro && !isExpiredTrial && (
            <p className="text-xs text-muted-foreground">
              Бесплатный тариф — <span className="text-foreground font-medium">10 переводов в сутки</span>.
            </p>
          )}
          {isExpiredTrial && (
            <p className="text-xs text-muted-foreground">
              Пробный Pro-период завершён. Оформите подписку, чтобы вернуть AI-оптимизацию.
            </p>
          )}
          {isActiveTrial && (
            <p className="text-xs text-muted-foreground">
              Пробный период — AI-оптимизация Pro. Активен ещё{" "}
              <span className="text-foreground font-medium">
                {trialDaysLeft}{" "}
                {trialDaysLeft === 1 ? "день" : trialDaysLeft >= 2 && trialDaysLeft <= 4 ? "дня" : "дней"}
              </span>
              {user.subscriptionExpiresAt && (
                <>, до{" "}
                  <span className="text-foreground font-medium">
                    {new Date(user.subscriptionExpiresAt).toLocaleDateString("ru-RU", {
                      day: "2-digit", month: "2-digit", year: "2-digit",
                    })}
                  </span>
                </>
              )}.
            </p>
          )}
          {isActiveSub && (
            <div className="space-y-1">
              <div className="flex items-center gap-2 text-primary">
                <CheckCircle className="w-4 h-4" />
                <span className="text-sm font-medium">AI-оптимизация Pro — без ограничений</span>
              </div>
              {user.subscriptionExpiresAt && (
                <p className="text-xs text-muted-foreground pl-6">
                  Активна до{" "}
                  <span className="text-foreground font-medium">
                    {new Date(user.subscriptionExpiresAt).toLocaleDateString("ru-RU", {
                      day: "2-digit", month: "2-digit", year: "2-digit",
                    })}
                  </span>
                </p>
              )}
            </div>
          )}

          {/* Daily quota (free users only) */}
          {!isPro && (
            <div className="border-t border-white/5 pt-4 space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-muted-foreground">Сегодня использовано</span>
                <span className="font-medium">{dailyUsed} / {DAILY_LIMIT}</span>
              </div>
              <div className="h-2 bg-white/5 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    dailyPercent >= 90 ? "bg-red-400" : dailyPercent >= 70 ? "bg-yellow-400" : "bg-primary"
                  }`}
                  style={{ width: `${dailyPercent}%` }}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {dailyRemaining > 0 ? (
                  <>Осталось <span className="text-foreground font-medium">{dailyRemaining}</span> переводов на сегодня. Лимит сбрасывается в полночь UTC.</>
                ) : (
                  <span className="text-red-400">Дневной лимит исчерпан. Лимит сбросится в полночь UTC.</span>
                )}
              </p>
            </div>
          )}

          {/* Auto-renew toggle (active subscribers only) */}
          {isActiveSub && (
            <div className="border-t border-white/5 pt-4 flex items-center justify-between gap-4">
              <div>
                <p className="text-sm font-medium">Автопродление</p>
                <p className="text-xs text-muted-foreground mt-0.5">
                  {autoRenew
                    ? "Подписка продлится автоматически до окончания периода"
                    : "Подписка не будет продлена автоматически"}
                </p>
              </div>
              <button
                onClick={() => toggleAutoRenew(!autoRenew)}
                disabled={togglingAutoRenew}
                className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus:outline-none disabled:opacity-50 disabled:cursor-not-allowed ${
                  autoRenew ? "bg-primary" : "bg-white/10"
                }`}
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                    autoRenew ? "translate-x-6" : "translate-x-1"
                  }`}
                />
              </button>
            </div>
          )}
        </div>


        {/* Token efficiency stats card — always shown once stats are loaded */}
        {tokenStats !== null && (() => {
          const hasData   = tokenStats.totalTranslations > 0;
          const tokensEn  = hasData ? Math.round(tokenStats.totalCharsOutput / CHARS_PER_TOKEN_EN) : 0;
          const tokensRu  = hasData ? Math.round(tokenStats.totalCharsInput  / CHARS_PER_TOKEN_RU) : 0;
          const saved     = Math.max(0, tokensRu - tokensEn);
          const savingsPct = tokensRu > 0 ? Math.round((saved / tokensRu) * 100) : 0;
          const expansion  = tokensEn > 0 ? Math.round((tokensRu / tokensEn - 1) * 100) : 0;
          return (
            <div className="bg-card border border-white/5 rounded-2xl p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h2 className="font-semibold">Эффективность промтов</h2>
                {hasData && (
                  <div className="flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20">
                    <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-xs font-semibold text-emerald-400">+{expansion}%&nbsp;контекст</span>
                  </div>
                )}
              </div>

              {!hasData ? (
                <p className="text-sm text-muted-foreground leading-relaxed">
                  Статистика появится после первой оптимизации промта через расширение.
                  Здесь будут отображаться сэкономленные токены и расширение контекстного окна по сравнению с русскоязычными промтами.
                </p>
              ) : (
                <>
                  {/* Main metrics row */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="bg-white/3 rounded-xl p-4 space-y-1">
                      <p className="text-xs text-muted-foreground">Токенов использовано</p>
                      <p className="text-2xl font-bold tracking-tight">{formatTokenCount(tokensEn)}</p>
                      <p className="text-[11px] text-muted-foreground/60">оптимизированные промты</p>
                    </div>
                    <div className="bg-white/3 rounded-xl p-4 space-y-1">
                      <p className="text-xs text-muted-foreground">Было бы на русском</p>
                      <p className="text-2xl font-bold tracking-tight text-muted-foreground">{formatTokenCount(tokensRu)}</p>
                      <p className="text-[11px] text-muted-foreground/60">без оптимизации</p>
                    </div>
                  </div>

                  {/* Savings bar */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-muted-foreground">Экономия токенов</span>
                      <span className="font-semibold text-emerald-400">
                        −{formatTokenCount(saved)}&nbsp;({savingsPct}%)
                      </span>
                    </div>
                    <div className="h-2 bg-white/5 rounded-full overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-emerald-400 transition-all"
                        style={{ width: `${Math.min(savingsPct, 100)}%` }}
                      />
                    </div>
                  </div>

                  {/* Footer stat */}
                  <div className="flex items-center justify-between border-t border-white/5 pt-3">
                    <span className="text-xs text-muted-foreground">Всего оптимизировано промтов</span>
                    <span className="text-sm font-semibold">
                      {tokenStats.totalTranslations.toLocaleString("ru-RU")}
                    </span>
                  </div>
                </>
              )}
            </div>
          );
        })()}

        {/* Trial payment block — shown for all trial states and post-trial */}
        {(isActiveTrial || isExpiredTrial) ? (
          <div className={`bg-card border rounded-2xl p-6 space-y-4 ${
            isExpiredTrial ? "border-white/10" : "border-primary/20"
          }`}>
            <div>
              <h2 className="font-semibold">
                {isExpiredTrial
                  ? "Пробный период завершён"
                  : trialDaysLeft <= 2
                  ? "Пробный период скоро закончится"
                  : "Продолжить Pro после пробного периода"}
              </h2>
              <p className="text-sm text-muted-foreground mt-1">
                {isExpiredTrial
                  ? "Оформите подписку, чтобы продолжить использовать AI-оптимизацию."
                  : trialDaysLeft <= 2
                  ? "Оформите подписку, чтобы не потерять доступ к Pro."
                  : "Оформите подписку сейчас — доступ Pro продолжится без перерыва."}
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="bg-[#0A0A0F] border border-white/10 rounded-xl p-4 flex flex-col">
                <div className="flex-1">
                  <div className="flex items-center gap-1.5 mb-1">
                    <div className="text-xs text-muted-foreground">На месяц</div>
                    {promoDiscountPrice && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-400 border border-orange-500/25">Promo</span>}
                  </div>
                  <div className="text-xl font-bold">
                    {promoDiscountPrice && <span className="text-sm font-normal text-muted-foreground line-through mr-1">{origPriceMonthly}</span>}
                    {priceMonthly} <span className="text-sm font-normal text-muted-foreground">₽</span>
                  </div>
                </div>
                {payUnavailable ? (
                  <button disabled className="mt-3 h-9 rounded-lg bg-white/5 text-sm opacity-60 cursor-not-allowed">Скоро</button>
                ) : (
                  <button
                    onClick={() => handlePay("monthly")}
                    disabled={payingPlan !== null}
                    className="mt-3 h-9 rounded-lg bg-white/10 border border-white/15 text-sm font-semibold hover:bg-white/15 disabled:opacity-50 transition-colors flex items-center justify-center"
                  >
                    {payingPlan === "monthly" ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : "Оплатить"}
                  </button>
                )}
              </div>
              <div className="bg-[#0A0A0F] border border-primary/40 rounded-xl p-4 flex flex-col shadow-[0_0_20px_-8px_rgba(0,240,255,0.12)]">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <div className="text-xs text-muted-foreground">На год</div>
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-primary/15 text-primary border border-primary/25">2 мес. бесплатно</span>
                    {promoDiscountPrice && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-400 border border-orange-500/25">Promo</span>}
                  </div>
                  <div className="text-xl font-bold">
                    {promoDiscountPrice && <span className="text-sm font-normal text-muted-foreground line-through mr-1">{Number(origPriceAnnual).toLocaleString("ru-RU")}</span>}
                    {promoDiscountPrice ? Number(promoDiscountPrice) * 10 : Number(priceAnnual).toLocaleString("ru-RU")} <span className="text-sm font-normal text-muted-foreground">₽</span>
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">{promoDiscountPrice ? promoDiscountPrice : pricePerMonthAnnual} ₽/мес</div>
                </div>
                {payUnavailable ? (
                  <button disabled className="mt-3 h-9 rounded-lg bg-primary/40 text-sm opacity-60 cursor-not-allowed">Скоро</button>
                ) : (
                  <button
                    onClick={() => handlePay("annual")}
                    disabled={payingPlan !== null}
                    className="mt-3 h-9 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 disabled:opacity-50 transition-colors flex items-center justify-center"
                  >
                    {payingPlan === "annual" ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : "Оплатить"}
                  </button>
                )}
              </div>
            </div>
            {payError && <p className="text-center text-xs text-red-400">{payError}</p>}
            {payUnavailable && <p className="text-center text-xs text-muted-foreground">Подключаем Т-Банк Эквайринг — скоро откроем оплату</p>}
          </div>
        ) : null}

        {/* Subscription plans (for active subscribers renewing or regular free users without trial CTA shown) */}
        {!isActiveTrial && !isExpiredTrial && (
          <div className="space-y-3">
            <h2 className="font-semibold">{isActiveSub ? "Продлить подписку" : "Оформить подписку"}</h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="bg-[#0A0A0F] border border-white/10 rounded-2xl p-5 flex flex-col">
                <div className="flex-1">
                  <div className="flex items-center gap-1.5 mb-1">
                    <div className="text-sm text-muted-foreground">На месяц</div>
                    {promoDiscountPrice && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-400 border border-orange-500/25">Promo</span>}
                  </div>
                  <div className="text-2xl font-bold">
                    {promoDiscountPrice && <span className="text-base font-normal text-muted-foreground line-through mr-1">{origPriceMonthly}</span>}
                    {priceMonthly} <span className="text-base font-normal text-muted-foreground">₽</span>
                  </div>
                </div>
                {payUnavailable ? (
                  <button disabled className="mt-4 h-10 rounded-lg bg-white/5 text-sm opacity-60 cursor-not-allowed">Скоро</button>
                ) : (
                  <button
                    onClick={() => handlePay("monthly")}
                    disabled={payingPlan !== null}
                    className="mt-4 h-10 rounded-lg bg-white/10 border border-white/15 text-sm font-semibold hover:bg-white/15 disabled:opacity-50 transition-colors flex items-center justify-center"
                  >
                    {payingPlan === "monthly" ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : "Оплатить"}
                  </button>
                )}
              </div>
              <div className="bg-[#0A0A0F] border border-primary/40 rounded-2xl p-5 flex flex-col shadow-[0_0_30px_-10px_rgba(0,240,255,0.12)]">
                <div className="flex-1">
                  <div className="flex items-center gap-2 mb-1 flex-wrap">
                    <div className="text-sm text-muted-foreground">На год</div>
                    <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-primary/15 text-primary border border-primary/25">4 месяца бесплатно</span>
                    {promoDiscountPrice && <span className="text-[10px] font-semibold px-1.5 py-0.5 rounded bg-orange-500/15 text-orange-400 border border-orange-500/25">Promo</span>}
                  </div>
                  <div className="text-2xl font-bold">
                    {promoDiscountPrice && <span className="text-base font-normal text-muted-foreground line-through mr-1">{Number(origPriceAnnual).toLocaleString("ru-RU")}</span>}
                    {promoDiscountPrice ? Number(promoDiscountPrice) * 10 : Number(priceAnnual).toLocaleString("ru-RU")} <span className="text-base font-normal text-muted-foreground">₽</span>
                  </div>
                  <div className="text-xs text-muted-foreground mt-0.5">{promoDiscountPrice ? promoDiscountPrice : pricePerMonthAnnual} ₽/мес</div>
                </div>
                {payUnavailable ? (
                  <button disabled className="mt-4 h-10 rounded-lg bg-primary/40 text-sm opacity-60 cursor-not-allowed">Скоро</button>
                ) : (
                  <button
                    onClick={() => handlePay("annual")}
                    disabled={payingPlan !== null}
                    className="mt-4 h-10 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 disabled:opacity-50 transition-colors flex items-center justify-center"
                  >
                    {payingPlan === "annual" ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" /> : "Оплатить"}
                  </button>
                )}
              </div>
            </div>
            {payError && <p className="text-center text-xs text-red-400">{payError}</p>}
            {!payUnavailable && !payError && (
              <p className="text-center text-xs text-muted-foreground">Безопасная оплата через Т-Банк Эквайринг</p>
            )}
            {payUnavailable && (
              <p className="text-center text-xs text-muted-foreground">Подключаем Т-Банк Эквайринг — скоро откроем оплату</p>
            )}
          </div>
        )}

        {/* Promo code input — shown when user is not yet subscribed (free / trial / expired) */}
        {!isActiveSub && (
          <div className="bg-card border border-white/5 rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2">
              <Tag className="w-4 h-4 text-muted-foreground" />
              <h2 className="font-semibold text-sm">Промо-код</h2>
            </div>

            {promoDiscountPrice ? (
              <div className="space-y-3">
                <div className="flex items-center gap-2 text-sm text-emerald-400">
                  <CheckCircle className="w-4 h-4 shrink-0" />
                  <span>{promoSuccess}</span>
                </div>
                <button
                  onClick={handleClearPromo}
                  className="text-xs text-muted-foreground hover:text-foreground transition-colors underline underline-offset-2"
                >
                  Убрать промо-код
                </button>
              </div>
            ) : (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={promoInput}
                  onChange={(e) => { setPromoInput(e.target.value.toUpperCase()); setPromoError(""); }}
                  onKeyDown={(e) => e.key === "Enter" && handleApplyPromo()}
                  placeholder="Введите код"
                  maxLength={64}
                  className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors font-mono uppercase tracking-widest placeholder:normal-case placeholder:tracking-normal placeholder:text-muted-foreground"
                />
                <button
                  onClick={handleApplyPromo}
                  disabled={promoApplying || !promoInput.trim()}
                  className="px-4 py-2 bg-primary text-primary-foreground text-sm font-medium rounded-lg hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center gap-1.5 shrink-0"
                >
                  {promoApplying ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : (
                    "Применить"
                  )}
                </button>
              </div>
            )}

            {promoError && <p className="text-xs text-red-400">{promoError}</p>}
          </div>
        )}

        {/* Custom instructions (snippets) */}
        <div className="bg-card border border-white/5 rounded-2xl overflow-hidden">
          <button
            onClick={() => { setSnipsOpen(o => !o); setSnipsError(""); setEditingId(null); }}
            className="w-full flex items-center gap-3 p-5 hover:bg-white/[0.02] transition-colors"
          >
            <div className="w-9 h-9 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
              <BookOpen className="w-4 h-4 text-primary" />
            </div>
            <div className="flex-1 text-left">
              <div className="font-semibold text-sm">Мои инструкции</div>
              <div className="text-xs text-muted-foreground mt-0.5">
                {snippets.length > 0
                  ? `${snippets.length} ${snippets.length === 1 ? "инструкция" : snippets.length <= 4 ? "инструкции" : "инструкций"} — добавляются к каждому промту`
                  : "Текст, который автоматически добавляется к каждому промту"}
              </div>
            </div>
            <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform duration-200 ${snipsOpen ? "rotate-180" : ""}`} />
          </button>

          {snipsOpen && (
            <div className="border-t border-white/5 p-5 space-y-4">
              {snipsLoading ? (
                <div className="flex items-center justify-center py-6">
                  <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                </div>
              ) : (
                <>
                  {/* Snippet list */}
                  {snippets.length === 0 ? (
                    <p className="text-sm text-muted-foreground text-center py-3">
                      Пока нет инструкций — добавьте первую ниже
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {snippets.map(s => (
                        <div key={s.id} className="rounded-xl border border-white/8 bg-white/[0.02] overflow-hidden">
                          {editingId === s.id ? (
                            <div className="p-3 space-y-2">
                              <input
                                value={editName}
                                onChange={e => setEditName(e.target.value)}
                                placeholder="Название"
                                maxLength={100}
                                className="w-full h-8 px-2.5 rounded-lg bg-background border border-white/10 text-sm focus:outline-none focus:border-primary/60 transition-colors"
                              />
                              <textarea
                                value={editText}
                                onChange={e => setEditText(e.target.value)}
                                placeholder="Текст инструкции"
                                maxLength={2000}
                                rows={3}
                                className="w-full px-2.5 py-2 rounded-lg bg-background border border-white/10 text-sm focus:outline-none focus:border-primary/60 transition-colors resize-none"
                              />
                              <div className="flex gap-2">
                                <button
                                  onClick={handleSnipSaveEdit}
                                  disabled={snipsSaving || !editName.trim() || !editText.trim()}
                                  className="h-8 px-3 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:brightness-110 disabled:opacity-50 transition-all"
                                >
                                  {snipsSaving ? "Сохраняем…" : "Сохранить"}
                                </button>
                                <button
                                  onClick={() => setEditingId(null)}
                                  className="h-8 px-3 rounded-lg border border-white/10 text-xs text-muted-foreground hover:text-foreground transition-colors"
                                >
                                  Отмена
                                </button>
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-start gap-3 p-3">
                              {/* Enable toggle */}
                              <button
                                onClick={() => handleSnipToggle(s.id)}
                                disabled={snipsSaving}
                                className={`relative mt-0.5 inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors focus:outline-none disabled:opacity-50 ${s.enabled ? "bg-primary" : "bg-white/15"}`}
                                aria-label={s.enabled ? "Выключить" : "Включить"}
                              >
                                <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${s.enabled ? "translate-x-4" : "translate-x-0.5"}`} />
                              </button>
                              {/* Text */}
                              <div className="flex-1 min-w-0">
                                <div className={`text-sm font-medium truncate ${s.enabled ? "text-foreground" : "text-muted-foreground"}`}>
                                  {s.name}
                                </div>
                                <div className="text-xs text-muted-foreground/70 mt-0.5 line-clamp-2 whitespace-pre-wrap break-words">
                                  {s.text}
                                </div>
                              </div>
                              {/* Actions */}
                              <div className="flex items-center gap-1 shrink-0">
                                <button
                                  onClick={() => startEdit(s)}
                                  className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-white/8 transition-colors"
                                  aria-label="Редактировать"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  onClick={() => handleSnipDelete(s.id)}
                                  disabled={snipsSaving}
                                  className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-red-400 hover:bg-red-400/10 disabled:opacity-50 transition-colors"
                                  aria-label="Удалить"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Add new snippet */}
                  {snippets.length < 50 && (
                    <div className="rounded-xl border border-dashed border-white/15 p-3 space-y-2">
                      <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-1">
                        <Plus className="w-3.5 h-3.5" />
                        Новая инструкция
                      </div>
                      <input
                        value={newSnipName}
                        onChange={e => { setNewSnipName(e.target.value); setSnipsError(""); }}
                        placeholder="Название (например: Отвечай кратко)"
                        maxLength={100}
                        className="w-full h-9 px-3 rounded-lg bg-background border border-white/10 text-sm focus:outline-none focus:border-primary/60 transition-colors"
                      />
                      <textarea
                        value={newSnipText}
                        onChange={e => { setNewSnipText(e.target.value); setSnipsError(""); }}
                        placeholder="Текст инструкции, который будет добавляться к каждому промту…"
                        maxLength={2000}
                        rows={3}
                        className="w-full px-3 py-2 rounded-lg bg-background border border-white/10 text-sm focus:outline-none focus:border-primary/60 transition-colors resize-none"
                      />
                      <button
                        onClick={handleSnipAdd}
                        disabled={snipsSaving || !newSnipName.trim() || !newSnipText.trim()}
                        className="h-9 px-4 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center gap-1.5"
                      >
                        {snipsSaving ? (
                          <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        ) : (
                          <><Plus className="w-4 h-4" /> Добавить</>
                        )}
                      </button>
                    </div>
                  )}

                  {snipsError && (
                    <p className="text-xs text-red-400 bg-red-400/10 border border-red-400/20 rounded-lg px-3 py-2">{snipsError}</p>
                  )}

                  <p className="text-xs text-muted-foreground/60">
                    Инструкции синхронизируются между устройствами автоматически.
                  </p>
                </>
              )}
            </div>
          )}
        </div>

        {/* Change password */}
        <div className="bg-card border border-white/5 rounded-2xl overflow-hidden">
          <button
            onClick={() => { setPwOpen(o => !o); setPwError(""); setPwSuccess(false); }}
            className="w-full flex items-center gap-3 p-5 hover:bg-white/[0.02] transition-colors"
          >
            <div className="w-9 h-9 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4 text-muted-foreground" />
            </div>
            <div className="flex-1 text-left">
              <div className="font-semibold text-sm">Изменить пароль</div>
              <div className="text-xs text-muted-foreground mt-0.5">Смените пароль от аккаунта</div>
            </div>
            <ChevronDown className={`w-4 h-4 text-muted-foreground transition-transform duration-200 ${pwOpen ? "rotate-180" : ""}`} />
          </button>

          {pwOpen && (
            <div className="border-t border-white/5 p-5">
              {pwSuccess ? (
                <div className="flex items-center gap-2 text-sm text-emerald-400">
                  <CheckCircle className="w-4 h-4 shrink-0" />
                  Пароль успешно изменён
                </div>
              ) : (
                <form onSubmit={handleChangePassword} className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">Текущий пароль</label>
                    <input
                      type="password"
                      autoComplete="current-password"
                      value={pwCurrent}
                      onChange={e => { setPwCurrent(e.target.value); setPwError(""); }}
                      required
                      className="w-full h-10 px-3 rounded-lg bg-background border border-white/10 text-sm focus:outline-none focus:border-primary/60 transition-colors"
                      placeholder="••••••••"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">Новый пароль</label>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={pwNew}
                      onChange={e => { setPwNew(e.target.value); setPwError(""); }}
                      required
                      minLength={8}
                      className="w-full h-10 px-3 rounded-lg bg-background border border-white/10 text-sm focus:outline-none focus:border-primary/60 transition-colors"
                      placeholder="Минимум 8 символов"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">Повторите новый пароль</label>
                    <input
                      type="password"
                      autoComplete="new-password"
                      value={pwConfirm}
                      onChange={e => { setPwConfirm(e.target.value); setPwError(""); }}
                      required
                      className="w-full h-10 px-3 rounded-lg bg-background border border-white/10 text-sm focus:outline-none focus:border-primary/60 transition-colors"
                      placeholder="••••••••"
                    />
                  </div>

                  {pwError && (
                    <p className="text-xs text-red-400 bg-red-400/10 border border-red-400/20 rounded-lg px-3 py-2">{pwError}</p>
                  )}

                  <div className="flex gap-2 pt-1">
                    <button
                      type="submit"
                      disabled={pwLoading}
                      className="h-9 px-4 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:brightness-110 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      {pwLoading ? "Сохраняем..." : "Сохранить"}
                    </button>
                    <button
                      type="button"
                      onClick={() => { setPwOpen(false); setPwError(""); setPwCurrent(""); setPwNew(""); setPwConfirm(""); }}
                      className="h-9 px-4 rounded-lg border border-white/10 text-sm text-muted-foreground hover:text-foreground hover:border-white/20 transition-colors"
                    >
                      Отмена
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>

        {/* Admin panel link */}
        {user.isAdmin && (
          <a
            href="/admin"
            className="flex items-center gap-3 bg-card border border-primary/20 rounded-2xl p-5 hover:border-primary/50 transition-colors group"
          >
            <div className="w-9 h-9 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4.5 h-4.5 text-primary" />
            </div>
            <div className="flex-1">
              <div className="font-semibold text-sm">Админка</div>
              <div className="text-xs text-muted-foreground mt-0.5">Пользователи, статистика, управление</div>
            </div>
            <span className="text-muted-foreground text-sm group-hover:text-foreground transition-colors">→</span>
          </a>
        )}

        {/* Support */}
        {!user.isAdmin && <a
          href="https://t.me/zipromt?direct"
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-3 bg-card border border-white/5 rounded-2xl p-5 hover:border-white/15 transition-colors group"
        >
          <div className="w-9 h-9 rounded-lg bg-white/5 border border-white/10 flex items-center justify-center shrink-0">
            <MessageCircle className="w-4 h-4 text-muted-foreground group-hover:text-foreground transition-colors" />
          </div>
          <div className="flex-1">
            <div className="font-semibold text-sm">Поддержка</div>
            <div className="text-xs text-muted-foreground mt-0.5">Написать в Telegram — ответим быстро</div>
          </div>
          <span className="text-muted-foreground text-sm group-hover:text-foreground transition-colors">→</span>
        </a>}

        {/* Extension install hint */}
        <div className="bg-card border border-white/5 rounded-2xl p-6">
          <h2 className="font-semibold mb-2">Установить расширение</h2>
          <p className="text-sm text-muted-foreground mb-4">
            Скачайте расширение для браузера и войдите в аккаунт, чтобы начать переводить промты.
          </p>
          <a
            href="https://chromewebstore.google.com/detail/zipromt/dbemnjgnkmgnmoelhofgmmlcnpejgjan?hl=ru"
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-2 h-10 px-5 rounded-lg bg-primary text-primary-foreground text-sm font-medium hover:brightness-110 transition-all"
          >
            Установить из Chrome Web Store
          </a>
        </div>
      </main>
    </div>
  );
}
