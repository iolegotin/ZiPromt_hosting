import { useState, useEffect, useCallback } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { apiFetch } from "@/lib/api";
import { Zap, Search, Users, CreditCard, TrendingUp, Calendar, ChevronLeft, ChevronRight, X, Check, LogOut } from "lucide-react";

interface AdminUser {
  id: string;
  email: string;
  firstName: string | null;
  translationsUsed: number;
  translationsLimit: number;
  subscriptionStatus: "free" | "active" | "expired";
  subscriptionExpiresAt: string | null;
  isAdmin: boolean;
  emailVerified: boolean;
  createdAt: string;
}

interface Stats {
  total: number;
  activeCount: number;
  todayCount: number;
  totalTranslations: number;
}

interface EditState {
  subscriptionStatus: "free" | "active" | "expired";
  translationsLimit: string;
  translationsUsed: string;
  subscriptionExpiresAt: string;
  isAdmin: boolean;
  emailVerified: boolean;
}

function formatDate(iso: string | null) {
  if (!iso) return "—";
  return new Date(iso).toLocaleDateString("ru-RU", { day: "2-digit", month: "2-digit", year: "numeric" });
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

export default function Admin() {
  const { user, isLoading, logout } = useAuth();
  const [, setLocation] = useLocation();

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

  function openEdit(u: AdminUser) {
    setEditing(u);
    setSaveError("");
    setEditState({
      subscriptionStatus: u.subscriptionStatus,
      translationsLimit: String(u.translationsLimit),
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
        translationsLimit: Number(editState.translationsLimit),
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
      setUsers((prev) => prev.map((u) => (u.id === editing.id ? data.user : u)));
      setEditing(null);
      setEditState(null);
      loadStats();
    } finally {
      setSaving(false);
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

  return (
    <div className="min-h-screen bg-background text-foreground">
      <nav className="border-b border-white/5 px-6 py-4">
        <div className="max-w-6xl mx-auto flex items-center justify-between">
          <a href="/" className="flex items-center gap-2">
            <div className="w-7 h-7 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center">
              <Zap className="w-3.5 h-3.5 text-primary" />
            </div>
            <span className="font-bold tracking-tight">OneClickGPT</span>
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

        {/* Search */}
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

        {/* Table */}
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
                    <th className="px-4 py-2.5 font-medium">Переводы</th>
                    <th className="px-4 py-2.5 font-medium">Подписка до</th>
                    <th className="px-4 py-2.5 font-medium">Зарегистрирован</th>
                    <th className="px-4 py-2.5" />
                  </tr>
                </thead>
                <tbody>
                  {users.map((u) => (
                    <tr key={u.id} className="border-b border-white/5 last:border-0 hover:bg-white/2 transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-medium text-foreground">{u.email}</div>
                        <div className="text-xs text-muted-foreground mt-0.5">
                          {u.firstName || "—"}
                          {u.isAdmin && <span className="ml-1.5 text-primary">Admin</span>}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <StatusBadge status={u.subscriptionStatus} />
                      </td>
                      <td className="px-4 py-3">
                        <span className={u.translationsUsed >= u.translationsLimit ? "text-red-400" : ""}>
                          {u.translationsUsed}
                        </span>
                        <span className="text-muted-foreground"> / {u.translationsLimit}</span>
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{formatDate(u.subscriptionExpiresAt)}</td>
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

          {/* Pagination */}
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
      </main>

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
              {/* Subscription status */}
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

              {/* Subscription expires */}
              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-1.5">Подписка действует до</label>
                <input
                  type="date"
                  value={editState.subscriptionExpiresAt}
                  onChange={(e) => setEditState((p) => p ? { ...p, subscriptionExpiresAt: e.target.value } : p)}
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                {/* Translations used */}
                <div>
                  <label className="block text-sm font-medium text-muted-foreground mb-1.5">Использовано</label>
                  <input
                    type="number"
                    min={0}
                    value={editState.translationsUsed}
                    onChange={(e) => setEditState((p) => p ? { ...p, translationsUsed: e.target.value } : p)}
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                  />
                </div>

                {/* Translations limit */}
                <div>
                  <label className="block text-sm font-medium text-muted-foreground mb-1.5">Лимит переводов</label>
                  <input
                    type="number"
                    min={0}
                    value={editState.translationsLimit}
                    onChange={(e) => setEditState((p) => p ? { ...p, translationsLimit: e.target.value } : p)}
                    className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                  />
                </div>
              </div>

              {/* emailVerified toggle */}
              <label className="flex items-center gap-3 cursor-pointer select-none">
                <div
                  onClick={() => setEditState((p) => p ? { ...p, emailVerified: !p.emailVerified } : p)}
                  className={`w-10 h-6 rounded-full transition-colors relative ${editState.emailVerified ? "bg-emerald-500" : "bg-white/10"}`}
                >
                  <div className={`absolute top-1 w-4 h-4 rounded-full transition-all ${editState.emailVerified ? "left-5 bg-white" : "left-1 bg-white/40"}`} />
                </div>
                <span className="text-sm text-muted-foreground">Email подтверждён</span>
              </label>

              {/* isAdmin toggle */}
              <label className="flex items-center gap-3 cursor-pointer select-none">
                <div
                  onClick={() => setEditState((p) => p ? { ...p, isAdmin: !p.isAdmin } : p)}
                  className={`w-10 h-6 rounded-full transition-colors relative ${editState.isAdmin ? "bg-primary" : "bg-white/10"}`}
                >
                  <div className={`absolute top-1 w-4 h-4 rounded-full transition-all ${editState.isAdmin ? "left-5 bg-white" : "left-1 bg-white/40"}`} />
                </div>
                <span className="text-sm text-muted-foreground">Права администратора</span>
              </label>

              {saveError && (
                <div className="text-sm text-red-400">{saveError}</div>
              )}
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
