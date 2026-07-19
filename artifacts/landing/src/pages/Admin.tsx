import { useState, useEffect, useCallback } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { apiFetch } from "@/lib/api";
import {
  Zap, Search, Users, CreditCard, TrendingUp, Calendar,
  ChevronLeft, ChevronRight, X, Check, LogOut, Settings,
  CheckCircle2, XCircle, Trash2, RefreshCw, Eye,
} from "lucide-react";

interface AdminUser {
  id: string;
  email: string;
  firstName: string | null;
  translationsUsed: number;
  subscriptionStatus: "free" | "active" | "expired";
  subscriptionExpiresAt: string | null;
  autoRenew: boolean;
  isAdmin: boolean;
  emailVerified: boolean;
  createdAt: string;
  lastPaymentAmount: number | null;
  lastPaymentDate: string | null;
  totalRevenue: number | null;
}

interface Payment {
  id: string;
  orderId: string;
  amount: number;
  currency: string;
  status: "pending" | "success" | "fail" | "refunded";
  tBankPaymentId: string | null;
  createdAt: string;
  userId: string;
  userEmail: string | null;
  subscriptionStatus: string | null;
}

interface Stats {
  total: number;
  activeCount: number;
  todayCount: number;
  totalTranslations: number;
}

interface UserDetailPayment {
  id: string;
  orderId: string;
  amount: number;
  currency: string;
  status: "pending" | "success" | "fail" | "refunded";
  plan: "monthly" | "annual";
  tBankPaymentId: string | null;
  createdAt: string;
}

interface UserDetailUser {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
  translationsUsed: number;
  translationsLimit: number;
  dailyTranslationsUsed: number;
  dailyTranslationsResetAt: string | null;
  subscriptionStatus: string;
  subscriptionExpiresAt: string | null;
  subscriptionPlan: string | null;
  autoRenew: boolean;
  rebillKey: string | null;
  isAdmin: boolean;
  emailVerified: boolean;
  trialUsed: boolean;
  createdAt: string;
  updatedAt: string;
}

interface UserDetail {
  user: UserDetailUser;
  payments: UserDetailPayment[];
}

interface EditState {
  subscriptionStatus: "free" | "active" | "expired";
  translationsUsed: string;
  subscriptionExpiresAt: string;
  isAdmin: boolean;
  emailVerified: boolean;
}

interface AppSettings {
  subscription_price_rub: string;
  subscription_days: string;
  shop_name: string;
  free_daily_limit: string;
  [key: string]: string;
}

interface TBankStatus {
  TBANK_TERMINAL_KEY: boolean;
  TBANK_SECRET_KEY: boolean;
  TBANK_API_URL: boolean;
}

type Tab = "users" | "payments" | "settings";

function formatDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });
}

function formatAmount(kopecks: number | null) {
  if (kopecks == null) return "—";
  return `${(kopecks / 100).toLocaleString("ru-RU")} ₽`;
}

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, string> = {
    active: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20",
    free: "bg-white/5 text-muted-foreground border-white/10",
    expired: "bg-red-500/10 text-red-400 border-red-500/20",
  };
  const labels: Record<string, string> = { active: "Подписка", free: "Бесплатный", expired: "Истекла" };
  return (
    <span className={`text-xs font-medium px-2 py-0.5 rounded-full border ${map[status] ?? map.free}`}>
      {labels[status] ?? status}
    </span>
  );
}

function PaymentStatusBadge({ status }: { status: string }) {
  const map: Record<string, { cls: string; label: string }> = {
    pending: { cls: "bg-yellow-500/10 text-yellow-400 border-yellow-500/20", label: "Ожидание" },
    success: { cls: "bg-emerald-500/10 text-emerald-400 border-emerald-500/20", label: "Успешно" },
    fail: { cls: "bg-red-500/10 text-red-400 border-red-500/20", label: "Ошибка" },
    refunded: { cls: "bg-blue-500/10 text-blue-400 border-blue-500/20", label: "Возврат" },
  };
  const { cls, label } = map[status] ?? map.pending;
  return (
    <span className={`text-xs font-medium px-2 py-0.5 rounded-full border ${cls}`}>
      {label}
    </span>
  );
}

export default function Admin() {
  const { user, isLoading, logout } = useAuth();
  const [, setLocation] = useLocation();
  const [activeTab, setActiveTab] = useState<Tab>("users");

  // Users tab state
  const [stats, setStats] = useState<Stats | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [search, setSearch] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [listLoading, setListLoading] = useState(false);
  const [editing, setEditing] = useState<AdminUser | null>(null);
  const [editState, setEditState] = useState<EditState | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [deleteConfirm, setDeleteConfirm] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState("");

  // Detail panel state
  const [detail, setDetail] = useState<UserDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [resetDailyConfirm, setResetDailyConfirm] = useState(false);
  const [resetDailyLoading, setResetDailyLoading] = useState(false);
  const [resetDailyError, setResetDailyError] = useState("");

  // Payments tab state
  const [payments, setPayments] = useState<Payment[]>([]);
  const [paymentsTotal, setPaymentsTotal] = useState(0);
  const [paymentsPage, setPaymentsPage] = useState(1);
  const [paymentsPages, setPaymentsPages] = useState(1);
  const [paymentsStatusFilter, setPaymentsStatusFilter] = useState("");
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [activatingUserId, setActivatingUserId] = useState<string | null>(null);

  // Settings tab state
  const [settingsForm, setSettingsForm] = useState<AppSettings>({
    subscription_price_rub: "299",
    subscription_days: "30",
    shop_name: "ZiPromt",
    free_daily_limit: "10",
  });
  const [tBankStatus, setTBankStatus] = useState<TBankStatus | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [settingsError, setSettingsError] = useState("");

  const LIMIT = 25;

  const loadStats = useCallback(async () => {
    const res = await apiFetch("/admin/stats");
    if (res.ok) setStats(await res.json());
  }, []);

  const loadUsers = useCallback(async () => {
    setListLoading(true);
    try {
      const params = new URLSearchParams({ page: String(page), limit: String(LIMIT) });
      if (search) params.set("search", search);
      const res = await apiFetch(`/admin/users?${params}`);
      if (res.ok) {
        const data = await res.json();
        setUsers(data.users);
        setTotal(data.total);
        setPages(data.pages);
      }
    } finally {
      setListLoading(false);
    }
  }, [page, search]);

  const loadPayments = useCallback(async () => {
    setPaymentsLoading(true);
    try {
      const params = new URLSearchParams({ page: String(paymentsPage), limit: String(LIMIT) });
      if (paymentsStatusFilter) params.set("status", paymentsStatusFilter);
      const res = await apiFetch(`/admin/payments?${params}`);
      if (res.ok) {
        const data = await res.json();
        setPayments(data.payments);
        setPaymentsTotal(data.total);
        setPaymentsPages(data.pages);
      }
    } finally {
      setPaymentsLoading(false);
    }
  }, [paymentsPage, paymentsStatusFilter]);

  const loadSettings = useCallback(async () => {
    const [settingsRes, statusRes] = await Promise.all([
      apiFetch("/admin/settings"),
      apiFetch("/admin/settings/tbank-status"),
    ]);
    if (settingsRes.ok) {
      const data = await settingsRes.json();
      setSettingsForm((prev) => ({ ...prev, ...data.settings }));
    }
    if (statusRes.ok) {
      setTBankStatus(await statusRes.json());
    }
  }, []);

  useEffect(() => {
    if (!isLoading) {
      if (!user) { setLocation("/login"); return; }
      if (!user.isAdmin) { setLocation("/dashboard"); return; }
      loadStats();
    }
  }, [isLoading, user, setLocation, loadStats]);

  useEffect(() => {
    if (user?.isAdmin) loadUsers();
  }, [user, loadUsers]);

  useEffect(() => {
    if (user?.isAdmin && activeTab === "payments") loadPayments();
  }, [user, activeTab, loadPayments]);

  useEffect(() => {
    if (user?.isAdmin && activeTab === "settings") loadSettings();
  }, [user, activeTab, loadSettings]);

  async function openDetail(userId: string) {
    setDetailLoading(true);
    setDetail(null);
    setResetDailyConfirm(false);
    setResetDailyError("");
    try {
      const res = await apiFetch(`/admin/users/${userId}`);
      if (res.ok) setDetail(await res.json());
    } finally {
      setDetailLoading(false);
    }
  }

  async function resetDailyCount() {
    if (!detail) return;
    setResetDailyLoading(true);
    setResetDailyError("");
    try {
      const res = await apiFetch(`/admin/users/${detail.user.id}`, {
        method: "PATCH",
        body: JSON.stringify({ dailyTranslationsUsed: 0 }),
      });
      const data = await res.json();
      if (!res.ok) { setResetDailyError(data.error ?? "Ошибка"); return; }
      setDetail((prev) => prev ? { ...prev, user: { ...prev.user, dailyTranslationsUsed: 0 } } : prev);
      setResetDailyConfirm(false);
    } finally {
      setResetDailyLoading(false);
    }
  }

  function openEdit(u: AdminUser) {
    setEditing(u);
    setSaveError("");
    setDeleteConfirm(false);
    setDeleteError("");
    setEditState({
      subscriptionStatus: u.subscriptionStatus,
      translationsUsed: String(u.translationsUsed),
      subscriptionExpiresAt: u.subscriptionExpiresAt
        ? u.subscriptionExpiresAt.slice(0, 10)
        : "",
      isAdmin: u.isAdmin,
      emailVerified: u.emailVerified,
    });
  }

  async function saveEdit() {
    if (!editing || !editState) return;
    setSaving(true);
    setSaveError("");
    try {
      const body: Record<string, unknown> = {
        subscriptionStatus: editState.subscriptionStatus,
        translationsUsed: Number(editState.translationsUsed),
        subscriptionExpiresAt: editState.subscriptionExpiresAt || null,
        isAdmin: editState.isAdmin,
        emailVerified: editState.emailVerified,
      };
      const res = await apiFetch(`/admin/users/${editing.id}`, {
        method: "PATCH",
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) { setSaveError(data.error ?? "Ошибка"); return; }
      setUsers((prev) => prev.map((u) => (u.id === editing.id ? { ...u, ...data.user } : u)));
      setEditing(null);
      setEditState(null);
      loadStats();
    } finally {
      setSaving(false);
    }
  }

  async function activateSubscription(userId: string) {
    setActivatingUserId(userId);
    try {
      const expiresAt = new Date();
      expiresAt.setDate(expiresAt.getDate() + 30);
      const res = await apiFetch(`/admin/users/${userId}`, {
        method: "PATCH",
        body: JSON.stringify({
          subscriptionStatus: "active",
          subscriptionExpiresAt: expiresAt.toISOString().slice(0, 10),
        }),
      });
      if (res.ok) {
        loadPayments();
        loadStats();
      }
    } finally {
      setActivatingUserId(null);
    }
  }

  async function deleteUser() {
    if (!editing) return;
    setDeleting(true);
    setDeleteError("");
    try {
      const res = await apiFetch(`/admin/users/${editing.id}`, { method: "DELETE" });
      const data = await res.json();
      if (!res.ok) { setDeleteError(data.error ?? "Ошибка удаления"); return; }
      setUsers((prev) => prev.filter((u) => u.id !== editing.id));
      setTotal((prev) => prev - 1);
      setEditing(null);
      setEditState(null);
      loadStats();
    } finally {
      setDeleting(false);
    }
  }

  async function saveSettings() {
    setSettingsSaving(true);
    setSettingsError("");
    setSettingsSaved(false);
    try {
      const res = await apiFetch("/admin/settings", {
        method: "PATCH",
        body: JSON.stringify({
          subscription_price_rub: settingsForm.subscription_price_rub,
          subscription_days: settingsForm.subscription_days,
          shop_name: settingsForm.shop_name,
          free_daily_limit: settingsForm.free_daily_limit,
        }),
      });
      if (res.ok) {
        setSettingsSaved(true);
        setTimeout(() => setSettingsSaved(false), 3000);
      } else {
        const data = await res.json();
        setSettingsError(data.error ?? "Ошибка сохранения");
      }
    } finally {
      setSettingsSaving(false);
    }
  }

  function handleSearch(e: React.FormEvent) {
    e.preventDefault();
    setSearch(searchInput);
    setPage(1);
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
      </div>
    );
  }

  if (!user?.isAdmin) return null;

  const tabs: { id: Tab; label: string; icon: React.ReactNode }[] = [
    { id: "users", label: "Пользователи", icon: <Users className="w-4 h-4" /> },
    { id: "payments", label: "Платежи", icon: <CreditCard className="w-4 h-4" /> },
    { id: "settings", label: "Настройки", icon: <Settings className="w-4 h-4" /> },
  ];

  return (
    <div className="min-h-screen bg-background text-foreground">
      <nav className="border-b border-white/5 px-6 py-4">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <a href="/" className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center">
              <Zap className="w-3.5 h-3.5 text-primary" />
            </div>
            <span className="font-bold tracking-tight">ZiPromt</span>
            <span className="text-xs text-muted-foreground ml-1">/ Администратор</span>
          </a>
          <button
            onClick={() => { logout(); setLocation("/"); }}
            className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors"
          >
            <LogOut className="w-4 h-4" />
            Выйти
          </button>
        </div>
      </nav>

      <main className="max-w-6xl mx-auto px-6 py-8 space-y-6">
        <h1 className="text-xl font-bold">Панель администратора</h1>

        {/* Stats */}
        {stats && (
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
            {[
              { icon: Users, label: "Всего пользователей", value: stats.total },
              { icon: CreditCard, label: "Активных подписок", value: stats.activeCount },
              { icon: Calendar, label: "Новых за сутки", value: stats.todayCount },
              { icon: TrendingUp, label: "Переводов всего", value: Number(stats.totalTranslations).toLocaleString("ru-RU") },
            ].map(({ icon: Icon, label, value }) => (
              <div key={label} className="bg-card border border-white/5 rounded-xl p-4 space-y-1">
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Icon className="w-4 h-4" />
                  <span className="text-xs">{label}</span>
                </div>
                <div className="text-2xl font-bold">{value}</div>
              </div>
            ))}
          </div>
        )}

        {/* Tabs */}
        <div className="flex gap-1 border-b border-white/5">
          {tabs.map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id)}
              className={`flex items-center gap-2 px-4 py-2.5 text-sm font-medium transition-colors border-b-2 -mb-px ${
                activeTab === tab.id
                  ? "text-foreground border-primary"
                  : "text-muted-foreground border-transparent hover:text-foreground"
              }`}
            >
              {tab.icon}
              {tab.label}
            </button>
          ))}
        </div>

        {/* Users tab */}
        {activeTab === "users" && (
          <>
            <form onSubmit={handleSearch} className="flex gap-2">
              <div className="relative flex-1 max-w-sm">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <input
                  type="text"
                  value={searchInput}
                  onChange={(e) => setSearchInput(e.target.value)}
                  placeholder="Поиск по email или имени..."
                  className="w-full bg-card border border-white/10 rounded-lg pl-9 pr-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 bg-primary text-primary-foreground text-sm font-medium rounded-lg hover:bg-primary/90 transition-colors"
              >
                Найти
              </button>
              {search && (
                <button
                  type="button"
                  onClick={() => { setSearch(""); setSearchInput(""); setPage(1); }}
                  className="px-3 py-2 bg-white/5 text-muted-foreground text-sm rounded-lg hover:bg-white/10 transition-colors"
                >
                  Сбросить
                </button>
              )}
            </form>

            <div className="bg-card border border-white/5 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-white/5 flex items-center justify-between">
                <span className="text-sm text-muted-foreground">
                  {total > 0 ? `${total} пользователей` : "Нет пользователей"}
                </span>
                <span className="text-sm text-muted-foreground">
                  Страница {page} из {pages}
                </span>
              </div>

              {listLoading ? (
                <div className="flex items-center justify-center py-16">
                  <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                </div>
              ) : users.length === 0 ? (
                <div className="text-center py-16 text-muted-foreground text-sm">Ничего не найдено</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-muted-foreground border-b border-white/5">
                        <th className="px-4 py-2.5 font-medium">Пользователь</th>
                        <th className="px-4 py-2.5 font-medium">Статус</th>
                        <th className="px-4 py-2.5 font-medium">Автопродл.</th>
                        <th className="px-4 py-2.5 font-medium">Переводы</th>
                        <th className="px-4 py-2.5 font-medium">Подписка до</th>
                        <th className="px-4 py-2.5 font-medium">Общий доход</th>
                        <th className="px-4 py-2.5 font-medium">Последний платёж</th>
                        <th className="px-4 py-2.5 font-medium">Зарегистрирован</th>
                        <th className="px-4 py-2.5" />
                      </tr>
                    </thead>
                    <tbody>
                      {users.map((u) => (
                        <tr key={u.id} className="border-b border-white/5 last:border-0 hover:bg-white/2 transition-colors">
                          <td className="px-4 py-3">
                            <button
                              onClick={() => openDetail(u.id)}
                              className="font-medium text-foreground hover:text-primary transition-colors underline-offset-2 hover:underline text-left"
                            >
                              {u.email}
                            </button>
                            <div className="text-xs text-muted-foreground mt-0.5">
                              {u.firstName || "—"}
                              {u.isAdmin && <span className="ml-1.5 text-primary">Admin</span>}
                            </div>
                          </td>
                          <td className="px-4 py-3">
                            <StatusBadge status={u.subscriptionStatus} />
                          </td>
                          <td className="px-4 py-3">
                            {u.autoRenew ? (
                              <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400">
                                <RefreshCw className="w-3 h-3" />
                                Вкл
                              </span>
                            ) : (
                              <span className="text-xs text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3">
                            {u.translationsUsed}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">{formatDate(u.subscriptionExpiresAt)}</td>
                          <td className="px-4 py-3">
                            {u.totalRevenue ? (
                              <span className="text-foreground font-medium">{formatAmount(u.totalRevenue)}</span>
                            ) : (
                              <span className="text-muted-foreground">—</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">
                            {u.lastPaymentAmount != null ? (
                              <div>
                                <div className="text-foreground">{formatAmount(u.lastPaymentAmount)}</div>
                                <div className="text-xs">{formatDate(u.lastPaymentDate)}</div>
                              </div>
                            ) : "—"}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">{formatDate(u.createdAt)}</td>
                          <td className="px-4 py-3 text-right">
                            <button
                              onClick={() => openEdit(u)}
                              className="text-xs text-primary hover:text-primary/80 transition-colors"
                            >
                              Изменить
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {pages > 1 && (
                <div className="flex items-center justify-center gap-2 px-4 py-3 border-t border-white/5">
                  <button
                    onClick={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page === 1}
                    className="p-1.5 rounded hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="text-sm text-muted-foreground">
                    {page} / {pages}
                  </span>
                  <button
                    onClick={() => setPage((p) => Math.min(pages, p + 1))}
                    disabled={page === pages}
                    className="p-1.5 rounded hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </>
        )}

        {/* Payments tab */}
        {activeTab === "payments" && (
          <>
            <div className="flex gap-2 flex-wrap">
              {[
                { value: "", label: "Все" },
                { value: "pending", label: "Ожидание" },
                { value: "success", label: "Успешно" },
                { value: "fail", label: "Ошибка" },
                { value: "refunded", label: "Возврат" },
              ].map(({ value, label }) => (
                <button
                  key={value}
                  onClick={() => { setPaymentsStatusFilter(value); setPaymentsPage(1); }}
                  className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors border ${
                    paymentsStatusFilter === value
                      ? "bg-primary/20 border-primary text-primary"
                      : "bg-white/5 border-white/10 text-muted-foreground hover:border-white/20"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div className="bg-card border border-white/5 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-white/5 flex items-center justify-between">
                <span className="text-sm text-muted-foreground">
                  {paymentsTotal > 0 ? `${paymentsTotal} транзакций` : "Нет транзакций"}
                </span>
                <span className="text-sm text-muted-foreground">
                  Страница {paymentsPage} из {paymentsPages}
                </span>
              </div>

              {paymentsLoading ? (
                <div className="flex items-center justify-center py-16">
                  <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                </div>
              ) : payments.length === 0 ? (
                <div className="text-center py-16 text-muted-foreground text-sm">Нет транзакций</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-muted-foreground border-b border-white/5">
                        <th className="px-4 py-2.5 font-medium">Заказ</th>
                        <th className="px-4 py-2.5 font-medium">Пользователь</th>
                        <th className="px-4 py-2.5 font-medium">Сумма</th>
                        <th className="px-4 py-2.5 font-medium">Статус</th>
                        <th className="px-4 py-2.5 font-medium">Подписка</th>
                        <th className="px-4 py-2.5 font-medium">Дата</th>
                        <th className="px-4 py-2.5" />
                      </tr>
                    </thead>
                    <tbody>
                      {payments.map((p) => (
                        <tr key={p.id} className="border-b border-white/5 last:border-0 hover:bg-white/2 transition-colors">
                          <td className="px-4 py-3">
                            <div className="font-mono text-xs text-muted-foreground">{p.orderId}</div>
                            {p.tBankPaymentId && (
                              <div className="text-xs text-muted-foreground/60 mt-0.5">TBank: {p.tBankPaymentId}</div>
                            )}
                          </td>
                          <td className="px-4 py-3 text-foreground">{p.userEmail ?? "—"}</td>
                          <td className="px-4 py-3 font-medium">{formatAmount(p.amount)}</td>
                          <td className="px-4 py-3"><PaymentStatusBadge status={p.status} /></td>
                          <td className="px-4 py-3">
                            {p.subscriptionStatus ? <StatusBadge status={p.subscriptionStatus} /> : "—"}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">{formatDate(p.createdAt)}</td>
                          <td className="px-4 py-3 text-right">
                            {p.status === "success" && p.subscriptionStatus !== "active" && (
                              <button
                                onClick={() => activateSubscription(p.userId)}
                                disabled={activatingUserId === p.userId}
                                className="text-xs text-emerald-400 hover:text-emerald-300 transition-colors disabled:opacity-50"
                              >
                                {activatingUserId === p.userId ? "..." : "Активировать"}
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {paymentsPages > 1 && (
                <div className="flex items-center justify-center gap-2 px-4 py-3 border-t border-white/5">
                  <button
                    onClick={() => setPaymentsPage((p) => Math.max(1, p - 1))}
                    disabled={paymentsPage === 1}
                    className="p-1.5 rounded hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="text-sm text-muted-foreground">
                    {paymentsPage} / {paymentsPages}
                  </span>
                  <button
                    onClick={() => setPaymentsPage((p) => Math.min(paymentsPages, p + 1))}
                    disabled={paymentsPage === paymentsPages}
                    className="p-1.5 rounded hover:bg-white/10 disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          </>
        )}

        {/* Settings tab */}
        {activeTab === "settings" && (
          <div className="space-y-6 max-w-xl">
            {/* Payment settings form */}
            <div className="bg-card border border-white/5 rounded-xl p-6 space-y-4">
              <h2 className="font-semibold text-sm">Параметры подписки</h2>

              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-1.5">
                  Цена подписки (₽)
                </label>
                <input
                  type="text"
                  value={settingsForm.subscription_price_rub}
                  onChange={(e) => setSettingsForm((p) => ({ ...p, subscription_price_rub: e.target.value }))}
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                  placeholder="299"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-1.5">
                  Период подписки (дней)
                </label>
                <input
                  type="text"
                  value={settingsForm.subscription_days}
                  onChange={(e) => setSettingsForm((p) => ({ ...p, subscription_days: e.target.value }))}
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                  placeholder="30"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-1.5">
                  Название магазина
                </label>
                <input
                  type="text"
                  value={settingsForm.shop_name}
                  onChange={(e) => setSettingsForm((p) => ({ ...p, shop_name: e.target.value }))}
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                  placeholder="ZiPromt"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-1.5">
                  Бесплатных переводов в сутки (Free)
                </label>
                <input
                  type="text"
                  value={settingsForm.free_daily_limit}
                  onChange={(e) => setSettingsForm((p) => ({ ...p, free_daily_limit: e.target.value }))}
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                  placeholder="10"
                />
              </div>

              {settingsError && <div className="text-sm text-red-400">{settingsError}</div>}

              <button
                onClick={saveSettings}
                disabled={settingsSaving}
                className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground text-sm font-medium rounded-lg hover:bg-primary/90 disabled:opacity-50 transition-colors"
              >
                {settingsSaving ? (
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : settingsSaved ? (
                  <><Check className="w-4 h-4" /> Сохранено</>
                ) : (
                  "Сохранить"
                )}
              </button>
            </div>

            {/* TBank integration checklist */}
            <div className="bg-card border border-white/5 rounded-xl p-6 space-y-4">
              <h2 className="font-semibold text-sm">Интеграция Т-Банк Эквайринг</h2>
              <p className="text-xs text-muted-foreground">
                Добавьте переменные окружения в настройках Replit, чтобы активировать приём платежей.
              </p>

              {tBankStatus ? (
                <div className="space-y-2">
                  {([
                    { key: "TBANK_TERMINAL_KEY" as const, label: "Terminal Key" },
                    { key: "TBANK_SECRET_KEY" as const, label: "Secret Key" },
                    { key: "TBANK_API_URL" as const, label: "API URL" },
                  ] as const).map(({ key, label }) => (
                    <div key={key} className="flex items-center gap-3">
                      {tBankStatus[key] ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-400 shrink-0" />
                      )}
                      <div>
                        <span className="text-sm font-mono">{key}</span>
                        <span className="text-xs text-muted-foreground ml-2">({label})</span>
                      </div>
                      <span className={`ml-auto text-xs font-medium ${tBankStatus[key] ? "text-emerald-400" : "text-red-400"}`}>
                        {tBankStatus[key] ? "добавлена" : "не добавлена"}
                      </span>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="flex items-center justify-center py-4">
                  <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                </div>
              )}

              {tBankStatus && (
                <div className={`text-xs px-3 py-2 rounded-lg ${
                  Object.values(tBankStatus).every(Boolean)
                    ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                    : "bg-yellow-500/10 text-yellow-400 border border-yellow-500/20"
                }`}>
                  {Object.values(tBankStatus).every(Boolean)
                    ? "Эквайринг настроен — приём платежей активен"
                    : "Добавьте все три переменные, чтобы включить оплату"}
                </div>
              )}
            </div>
          </div>
        )}
      </main>

      {/* User Detail Panel */}
      {(detailLoading || detail) && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-sm z-50 flex justify-end"
          onClick={(e) => { if (e.target === e.currentTarget) setDetail(null); }}
        >
          <div className="bg-[#0d0d1a] border-l border-white/10 w-full max-w-lg h-full overflow-y-auto flex flex-col shadow-2xl">
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/5 sticky top-0 bg-[#0d0d1a] z-10">
              <div>
                <div className="font-semibold text-sm truncate max-w-xs">{detail?.user.email ?? "Загрузка..."}</div>
                {detail && (
                  <div className="text-xs text-muted-foreground mt-0.5">
                    Зарегистрирован {formatDate(detail.user.createdAt)}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0 ml-4">
                {detail && (
                  <button
                    onClick={() => { setDetail(null); openEdit(users.find(u => u.id === detail.user.id)!); }}
                    className="flex items-center gap-1.5 text-xs text-primary hover:text-primary/80 px-3 py-1.5 rounded-lg bg-primary/10 border border-primary/20 transition-colors"
                  >
                    <Eye className="w-3.5 h-3.5" />
                    Изменить
                  </button>
                )}
                <button
                  onClick={() => setDetail(null)}
                  className="p-1.5 rounded-lg hover:bg-white/10 text-muted-foreground transition-colors"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {detailLoading && (
              <div className="flex items-center justify-center flex-1 py-20">
                <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
              </div>
            )}

            {detail && (
              <div className="px-6 py-5 space-y-6">
                {/* Profile */}
                <section>
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Профиль</h3>
                  <div className="bg-white/3 border border-white/8 rounded-xl divide-y divide-white/5">
                    {[
                      { label: "Email", value: detail.user.email },
                      { label: "Имя", value: [detail.user.firstName, detail.user.lastName].filter(Boolean).join(" ") || "—" },
                      { label: "Email подтверждён", value: detail.user.emailVerified ? "Да" : "Нет" },
                      { label: "Администратор", value: detail.user.isAdmin ? "Да" : "Нет" },
                      { label: "ID", value: <span className="font-mono text-[11px] text-muted-foreground break-all">{detail.user.id}</span> },
                    ].map(({ label, value }) => (
                      <div key={label} className="flex items-start justify-between px-4 py-2.5 gap-3">
                        <span className="text-xs text-muted-foreground shrink-0">{label}</span>
                        <span className="text-xs text-foreground text-right">{value}</span>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Subscription */}
                <section>
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Подписка</h3>
                  <div className="bg-white/3 border border-white/8 rounded-xl divide-y divide-white/5">
                    {[
                      { label: "Статус", value: <StatusBadge status={detail.user.subscriptionStatus} /> },
                      { label: "Тарифный план", value: { monthly: "Месяц", annual: "Год" }[detail.user.subscriptionPlan ?? ""] ?? "—" },
                      { label: "Действует до", value: formatDate(detail.user.subscriptionExpiresAt) },
                      { label: "Автопродление", value: detail.user.autoRenew ? "Включено" : "Выключено" },
                      { label: "Пробный использован", value: detail.user.trialUsed ? "Да" : "Нет" },
                      { label: "RebillId", value: detail.user.rebillKey
                        ? <span className="font-mono text-[11px] break-all">{detail.user.rebillKey}</span>
                        : "—" },
                    ].map(({ label, value }) => (
                      <div key={label} className="flex items-start justify-between px-4 py-2.5 gap-3">
                        <span className="text-xs text-muted-foreground shrink-0">{label}</span>
                        <span className="text-xs text-foreground text-right">{value}</span>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Stats */}
                <section>
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">Статистика</h3>
                  <div className="bg-white/3 border border-white/8 rounded-xl divide-y divide-white/5">
                    {[
                      { label: "Переводов всего", value: detail.user.translationsUsed.toLocaleString("ru-RU") },
                      { label: "Лимит переводов", value: detail.user.translationsLimit.toLocaleString("ru-RU") },
                    ].map(({ label, value }) => (
                      <div key={label} className="flex items-start justify-between px-4 py-2.5 gap-3">
                        <span className="text-xs text-muted-foreground shrink-0">{label}</span>
                        <span className="text-xs text-foreground text-right">{value}</span>
                      </div>
                    ))}
                    <div className="flex items-center justify-between px-4 py-2.5 gap-3">
                      <span className="text-xs text-muted-foreground shrink-0">Сегодня использовано</span>
                      <div className="flex items-center gap-2">
                        <span className="text-xs text-foreground">{detail.user.dailyTranslationsUsed}</span>
                        {!resetDailyConfirm ? (
                          <button
                            onClick={() => { setResetDailyConfirm(true); setResetDailyError(""); }}
                            className="text-[10px] px-2 py-0.5 rounded border border-white/10 text-muted-foreground hover:text-foreground hover:border-white/25 transition-colors"
                          >
                            Сбросить
                          </button>
                        ) : (
                          <div className="flex items-center gap-1.5">
                            <button
                              onClick={resetDailyCount}
                              disabled={resetDailyLoading}
                              className="text-[10px] px-2 py-0.5 rounded border border-amber-500/40 text-amber-400 hover:bg-amber-500/10 transition-colors disabled:opacity-50"
                            >
                              {resetDailyLoading ? "..." : "Подтвердить"}
                            </button>
                            <button
                              onClick={() => { setResetDailyConfirm(false); setResetDailyError(""); }}
                              className="text-[10px] px-2 py-0.5 rounded border border-white/10 text-muted-foreground hover:text-foreground transition-colors"
                            >
                              Отмена
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                    {resetDailyError && (
                      <div className="px-4 py-2 text-xs text-red-400">{resetDailyError}</div>
                    )}
                    {[
                      { label: "Сброс лимита", value: formatDate(detail.user.dailyTranslationsResetAt) },
                      { label: "Последнее обновление", value: formatDate(detail.user.updatedAt) },
                    ].map(({ label, value }) => (
                      <div key={label} className="flex items-start justify-between px-4 py-2.5 gap-3">
                        <span className="text-xs text-muted-foreground shrink-0">{label}</span>
                        <span className="text-xs text-foreground text-right">{value}</span>
                      </div>
                    ))}
                  </div>
                </section>

                {/* Payments */}
                <section>
                  <h3 className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-3">
                    Платежи
                    {detail.payments.length > 0 && (
                      <span className="ml-2 text-[10px] font-normal text-muted-foreground normal-case">
                        ({detail.payments.length})
                      </span>
                    )}
                  </h3>
                  {detail.payments.length === 0 ? (
                    <div className="text-xs text-muted-foreground text-center py-6 bg-white/3 border border-white/8 rounded-xl">
                      Платежей нет
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {detail.payments.map((p) => (
                        <div key={p.id} className="bg-white/3 border border-white/8 rounded-xl px-4 py-3 space-y-1.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-sm font-semibold">{formatAmount(p.amount)}</span>
                            <div className="flex items-center gap-2">
                              <span className="text-[10px] text-muted-foreground">
                                {{ monthly: "Месяц", annual: "Год" }[p.plan]}
                              </span>
                              <PaymentStatusBadge status={p.status} />
                            </div>
                          </div>
                          <div className="text-xs text-muted-foreground">{formatDate(p.createdAt)}</div>
                          <div className="font-mono text-[10px] text-muted-foreground/60 break-all">{p.orderId}</div>
                          {p.tBankPaymentId && (
                            <div className="font-mono text-[10px] text-muted-foreground/40">TBank: {p.tBankPaymentId}</div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Edit modal */}
      {editing && editState && (
        <div
          className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4"
          onClick={(e) => { if (e.target === e.currentTarget) setEditing(null); }}
        >
          <div className="bg-[#0d0d1a] border border-white/10 rounded-2xl w-full max-w-md shadow-xl">
            <div className="flex items-center justify-between px-6 py-4 border-b border-white/5">
              <div>
                <div className="font-semibold">{editing.email}</div>
                <div className="text-xs text-muted-foreground mt-0.5">
                  Зарегистрирован {formatDate(editing.createdAt)}
                </div>
              </div>
              <button
                onClick={() => setEditing(null)}
                className="p-1.5 rounded-lg hover:bg-white/10 transition-colors text-muted-foreground"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-6 py-5 space-y-4">
              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-1.5">Статус подписки</label>
                <div className="flex gap-2">
                  {(["free", "active", "expired"] as const).map((s) => (
                    <button
                      key={s}
                      onClick={() => setEditState((p) => p ? { ...p, subscriptionStatus: s } : p)}
                      className={`flex-1 py-1.5 rounded-lg text-sm font-medium border transition-colors ${
                        editState.subscriptionStatus === s
                          ? "bg-primary/20 border-primary text-primary"
                          : "bg-white/5 border-white/10 text-muted-foreground hover:border-white/20"
                      }`}
                    >
                      {{ free: "Бесплатный", active: "Подписка", expired: "Истекла" }[s]}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-1.5">Подписка действует до</label>
                <input
                  type="date"
                  value={editState.subscriptionExpiresAt}
                  onChange={(e) => setEditState((p) => p ? { ...p, subscriptionExpiresAt: e.target.value } : p)}
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                />
              </div>

              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-1.5">Использовано переводов</label>
                <input
                  type="number"
                  min={0}
                  value={editState.translationsUsed}
                  onChange={(e) => setEditState((p) => p ? { ...p, translationsUsed: e.target.value } : p)}
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                />
              </div>

              <label className="flex items-center gap-3 cursor-pointer select-none">
                <div
                  onClick={() => setEditState((p) => p ? { ...p, emailVerified: !p.emailVerified } : p)}
                  className={`w-10 h-6 rounded-full transition-colors relative ${editState.emailVerified ? "bg-emerald-500" : "bg-white/10"}`}
                >
                  <div className={`absolute top-1 w-4 h-4 rounded-full transition-all ${editState.emailVerified ? "left-5 bg-white" : "left-1 bg-white/40"}`} />
                </div>
                <span className="text-sm text-muted-foreground">Email подтверждён</span>
              </label>

              <label className="flex items-center gap-3 cursor-pointer select-none">
                <div
                  onClick={() => setEditState((p) => p ? { ...p, isAdmin: !p.isAdmin } : p)}
                  className={`w-10 h-6 rounded-full transition-colors relative ${editState.isAdmin ? "bg-primary" : "bg-white/10"}`}
                >
                  <div className={`absolute top-1 w-4 h-4 rounded-full transition-all ${editState.isAdmin ? "left-5 bg-white" : "left-1 bg-white/40"}`} />
                </div>
                <span className="text-sm text-muted-foreground">Права администратора</span>
              </label>

              {saveError && <div className="text-sm text-red-400">{saveError}</div>}

              <div className="border-t border-white/5 pt-4">
                {!deleteConfirm ? (
                  <button
                    onClick={() => setDeleteConfirm(true)}
                    className="flex items-center gap-2 text-sm text-red-400/70 hover:text-red-400 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                    Удалить аккаунт
                  </button>
                ) : (
                  <div className="space-y-3">
                    <p className="text-xs text-red-400 leading-relaxed">
                      Удаление необратимо — все данные пользователя и его платежи будут удалены безвозвратно.
                    </p>
                    {deleteError && <p className="text-xs text-red-400">{deleteError}</p>}
                    <div className="flex gap-2">
                      <button
                        onClick={() => { setDeleteConfirm(false); setDeleteError(""); }}
                        className="flex-1 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-muted-foreground hover:bg-white/10 transition-colors"
                      >
                        Отмена
                      </button>
                      <button
                        onClick={deleteUser}
                        disabled={deleting}
                        className="flex-1 py-1.5 rounded-lg bg-red-500/20 border border-red-500/40 text-xs text-red-400 font-semibold hover:bg-red-500/30 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5"
                      >
                        {deleting ? (
                          <div className="w-3.5 h-3.5 border-2 border-red-400 border-t-transparent rounded-full animate-spin" />
                        ) : (
                          <><Trash2 className="w-3.5 h-3.5" /> Подтвердить удаление</>
                        )}
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="px-6 pb-5 flex gap-3">
              <button
                onClick={() => setEditing(null)}
                className="flex-1 py-2 rounded-lg bg-white/5 border border-white/10 text-sm text-muted-foreground hover:bg-white/10 transition-colors"
              >
                Отмена
              </button>
              <button
                onClick={saveEdit}
                disabled={saving}
                className="flex-1 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors flex items-center justify-center gap-2"
              >
                {saving ? (
                  <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                ) : (
                  <><Check className="w-4 h-4" /> Сохранить</>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
