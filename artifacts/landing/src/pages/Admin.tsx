import { useState, useEffect, useCallback } from "react";
import { useLocation } from "wouter";
import { useAuth } from "@/hooks/useAuth";
import { apiFetch } from "@/lib/api";
import {
  Zap, Search, Users, CreditCard, Calendar, Database,
  ChevronLeft, ChevronRight, X, Check, LogOut, Settings,
  CheckCircle2, XCircle, Trash2, RefreshCw, Eye, Tag, Mail, Send,
  FileText, Plus,
} from "lucide-react";
import {
  ResponsiveContainer, LineChart, Line, Tooltip, ReferenceLine,
} from "recharts";

interface AdminUser {
  id: string;
  email: string;
  firstName: string | null;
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
}

interface CacheTrendPoint {
  timestamp: number;
  hits: number;
  requests: number;
  hitRate: number | null;
}

interface CacheStats {
  entries: number;
  hits: number;
  totalRequests: number;
  trend: CacheTrendPoint[];
}

interface OptimizeStatus {
  configured: string;
  lastUsed: string | null;
  lastUsedAt: number | null;
  isFallback: boolean | null;
}

function fmtAgo(ms: number): string {
  const diff = Math.floor((Date.now() - ms) / 1000);
  if (diff < 60) return `${diff} с назад`;
  if (diff < 3600) return `${Math.floor(diff / 60)} мин назад`;
  return `${Math.floor(diff / 3600)} ч назад`;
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
  promoCode: string | null;
}

interface UserDetailUser {
  id: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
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
  usedPromoCode: string | null;
  createdAt: string;
  updatedAt: string;
}

interface UserDetail {
  user: UserDetailUser;
  payments: UserDetailPayment[];
}

interface EditState {
  subscriptionStatus: "free" | "active" | "expired";
  subscriptionExpiresAt: string;
  isAdmin: boolean;
  emailVerified: boolean;
}

interface AppSettings {
  subscription_price_rub: string;
  subscription_days: string;
  shop_name: string;
  free_daily_limit: string;
  ai_provider: string;
  [key: string]: string;
}

interface TBankStatus {
  TBANK_TERMINAL_KEY: boolean;
  TBANK_SECRET_KEY: boolean;
  TBANK_API_URL: boolean;
}

interface PromoCode {
  id: string;
  code: string;
  discountPriceRub: number | null;
  grantMonths: number | null;
  maxUses: number | null;
  usesCount: number;
  isActive: boolean;
  createdAt: string;
}

type Tab = "users" | "payments" | "settings" | "promo" | "broadcast" | "blog";

interface BlogAdminPost {
  id: string;
  slug: string;
  title: string;
  excerpt: string | null;
  content: string;
  coverImage: string | null;
  published: boolean;
  publishedAt: string | null;
  createdAt: string;
}

interface BroadcastRecipient {
  id: string;
  email: string;
  firstName: string | null;
  subscriptionStatus: string;
}

interface BroadcastResult {
  sent: number;
  failed: number;
  errors: { email: string; error: string }[];
}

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
  const [cacheStats, setCacheStats] = useState<CacheStats | null>(null);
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

  // Promo codes tab state
  const [promoCodes, setPromoCodes] = useState<PromoCode[]>([]);
  const [promoLoading, setPromoLoading] = useState(false);
  const [promoCreateCode, setPromoCreateCode] = useState("");
  const [promoCreateType, setPromoCreateType] = useState<"discount" | "grant">("discount");
  const [promoCreatePrice, setPromoCreatePrice] = useState("");
  const [promoCreateGrantMonths, setPromoCreateGrantMonths] = useState<-1 | 0 | 1 | 3>(1);
  const [promoCreateMaxUses, setPromoCreateMaxUses] = useState("");
  const [promoCreating, setPromoCreating] = useState(false);
  const [promoCreateError, setPromoCreateError] = useState("");
  const [promoCreateSuccess, setPromoCreateSuccess] = useState(false);
  const [promoToggling, setPromoToggling] = useState<string | null>(null);
  const [promoDeleting, setPromoDeleting] = useState<string | null>(null);
  const [promoDeleteConfirm, setPromoDeleteConfirm] = useState<string | null>(null);

  // Broadcast tab state
  const [bcStatus, setBcStatus] = useState("all");
  const [bcEmailVerified, setBcEmailVerified] = useState("");
  const [bcSearch, setBcSearch] = useState("");
  const [bcSpecific, setBcSpecific] = useState("");
  const [bcSubject, setBcSubject] = useState("");
  const [bcBody, setBcBody] = useState("");
  const [bcPreviewing, setBcPreviewing] = useState(false);
  const [bcRecipients, setBcRecipients] = useState<BroadcastRecipient[] | null>(null);
  const [bcCapped, setBcCapped] = useState(false);
  const [bcSending, setBcSending] = useState(false);
  const [bcResult, setBcResult] = useState<BroadcastResult | null>(null);
  const [bcError, setBcError] = useState("");
  const [bcConfirm, setBcConfirm] = useState(false);

  // Blog tab state
  const [blogPosts, setBlogPosts] = useState<BlogAdminPost[]>([]);
  const [blogLoading, setBlogLoading] = useState(false);
  const [blogView, setBlogView] = useState<"list" | "editor">("list");
  const [editingPost, setEditingPost] = useState<BlogAdminPost | null>(null);
  const [blogForm, setBlogForm] = useState({ title: "", slug: "", excerpt: "", content: "", coverImage: "", published: false });
  const [blogSaving, setBlogSaving] = useState(false);
  const [blogError, setBlogError] = useState("");
  const [blogDeleteId, setBlogDeleteId] = useState<string | null>(null);

  // Settings tab state
  const [settingsForm, setSettingsForm] = useState<AppSettings>({
    subscription_price_rub: "299",
    subscription_days: "30",
    shop_name: "ZiPromt",
    free_daily_limit: "10",
    ai_provider: "deepseek",
  });
  const [tBankStatus, setTBankStatus] = useState<TBankStatus | null>(null);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const [settingsError, setSettingsError] = useState("");
  const [optimizeStatus, setOptimizeStatus] = useState<OptimizeStatus | null>(null);

  const LIMIT = 25;

  const loadStats = useCallback(async () => {
    const res = await apiFetch("/admin/stats");
    if (res.ok) setStats(await res.json());
  }, []);

  const loadCacheStats = useCallback(async () => {
    const res = await apiFetch("/admin/cache-stats");
    if (res.ok) setCacheStats(await res.json());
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

  const loadOptimizeStatus = useCallback(async () => {
    const res = await apiFetch("/admin/optimize-status");
    if (res.ok) setOptimizeStatus(await res.json());
  }, []);

  const loadBlogPosts = useCallback(async () => {
    setBlogLoading(true);
    try {
      const res = await apiFetch("/admin/blog/posts");
      if (res.ok) { const d = await res.json(); setBlogPosts(d.posts); }
    } finally { setBlogLoading(false); }
  }, []);

  const loadPromoCodes = useCallback(async () => {
    setPromoLoading(true);
    try {
      const res = await apiFetch("/admin/promo-codes");
      if (res.ok) {
        const data = await res.json();
        setPromoCodes(data.codes);
      }
    } finally {
      setPromoLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!isLoading) {
      if (!user) { setLocation("/login"); return; }
      if (!user.isAdmin) { setLocation("/dashboard"); return; }
      loadStats();
      loadCacheStats();
    }
  }, [isLoading, user, setLocation, loadStats, loadCacheStats]);

  useEffect(() => {
    if (user?.isAdmin) loadUsers();
  }, [user, loadUsers]);

  useEffect(() => {
    if (user?.isAdmin && activeTab === "payments") loadPayments();
  }, [user, activeTab, loadPayments]);

  useEffect(() => {
    if (!user?.isAdmin || activeTab !== "settings") return;
    loadSettings();
    loadOptimizeStatus();
    const id = setInterval(loadOptimizeStatus, 30_000);
    return () => clearInterval(id);
  }, [user, activeTab, loadSettings, loadOptimizeStatus]);

  useEffect(() => {
    if (user?.isAdmin && activeTab === "promo") loadPromoCodes();
  }, [user, activeTab, loadPromoCodes]);

  useEffect(() => {
    if (user?.isAdmin && activeTab === "blog") loadBlogPosts();
  }, [user, activeTab, loadBlogPosts]);

  function slugify(s: string) {
    return s.toLowerCase()
      .replace(/[а-яёА-ЯЁ]/g, c => ({ а:"a",б:"b",в:"v",г:"g",д:"d",е:"e",ё:"yo",ж:"zh",з:"z",и:"i",й:"j",к:"k",л:"l",м:"m",н:"n",о:"o",п:"p",р:"r",с:"s",т:"t",у:"u",ф:"f",х:"kh",ц:"ts",ч:"ch",ш:"sh",щ:"shch",ъ:"",ы:"y",ь:"",э:"e",ю:"yu",я:"ya" }[c.toLowerCase()] ?? ""))
      .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  }

  async function handleBlogSave() {
    setBlogSaving(true); setBlogError("");
    try {
      const method = editingPost ? "PUT" : "POST";
      const url = editingPost ? `/admin/blog/posts/${editingPost.id}` : "/admin/blog/posts";
      const res = await apiFetch(url, { method, body: JSON.stringify(blogForm) });
      const d = await res.json();
      if (!res.ok) { setBlogError(d.error ?? "Ошибка сохранения"); return; }
      await loadBlogPosts();
      setBlogView("list");
    } catch { setBlogError("Ошибка соединения"); }
    finally { setBlogSaving(false); }
  }

  async function handleBlogDelete(id: string) {
    await apiFetch(`/admin/blog/posts/${id}`, { method: "DELETE" });
    setBlogDeleteId(null);
    setBlogPosts(p => p.filter(x => x.id !== id));
  }

  async function createPromoCode(e: React.FormEvent) {
    e.preventDefault();
    setPromoCreating(true);
    setPromoCreateError("");
    setPromoCreateSuccess(false);
    try {
      const body =
        promoCreateType === "discount"
          ? {
              type: "discount",
              code: promoCreateCode,
              discountPriceRub: parseInt(promoCreatePrice, 10),
              maxUses: promoCreateMaxUses ? parseInt(promoCreateMaxUses, 10) : null,
            }
          : {
              type: "grant",
              code: promoCreateCode,
              grantMonths: promoCreateGrantMonths,
              maxUses: promoCreateMaxUses ? parseInt(promoCreateMaxUses, 10) : null,
            };
      const res = await apiFetch("/admin/promo-codes", {
        method: "POST",
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok) { setPromoCreateError(data.error ?? "Ошибка создания"); return; }
      setPromoCodes((prev) => [data.promo, ...prev]);
      setPromoCreateCode("");
      setPromoCreatePrice("");
      setPromoCreateMaxUses("");
      setPromoCreateSuccess(true);
      setTimeout(() => setPromoCreateSuccess(false), 3000);
    } finally {
      setPromoCreating(false);
    }
  }

  async function deletePromoCode(id: string) {
    setPromoDeleting(id);
    try {
      const res = await apiFetch(`/admin/promo-codes/${id}`, { method: "DELETE" });
      if (res.ok) {
        setPromoCodes((prev) => prev.filter((c) => c.id !== id));
      }
    } finally {
      setPromoDeleting(null);
      setPromoDeleteConfirm(null);
    }
  }

  async function togglePromoCode(id: string, isActive: boolean) {
    setPromoToggling(id);
    try {
      const res = await apiFetch(`/admin/promo-codes/${id}`, {
        method: "PATCH",
        body: JSON.stringify({ isActive }),
      });
      if (res.ok) {
        setPromoCodes((prev) => prev.map((c) => (c.id === id ? { ...c, isActive } : c)));
      }
    } finally {
      setPromoToggling(null);
    }
  }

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

  async function previewBroadcast() {
    setBcPreviewing(true);
    setBcError("");
    setBcResult(null);
    try {
      const params = new URLSearchParams();
      if (bcSpecific.trim()) {
        params.set("specificEmails", bcSpecific.split(/[\n,]+/).map((e) => e.trim()).filter(Boolean).join(","));
      } else {
        if (bcStatus !== "all") params.set("status", bcStatus);
        if (bcEmailVerified) params.set("emailVerified", bcEmailVerified);
        if (bcSearch.trim()) params.set("search", bcSearch.trim());
      }
      const res = await apiFetch(`/admin/broadcast/preview?${params}`);
      const data = await res.json();
      if (!res.ok) { setBcError(data.error ?? "Ошибка"); return; }
      setBcRecipients(data.recipients);
      setBcCapped(data.capped);
    } finally {
      setBcPreviewing(false);
    }
  }

  async function sendBroadcast() {
    if (!bcSubject.trim() || !bcBody.trim()) {
      setBcError("Заполните тему и текст письма");
      return;
    }
    setBcSending(true);
    setBcError("");
    setBcConfirm(false);
    try {
      const body: Record<string, unknown> = { subject: bcSubject.trim(), body: bcBody.trim() };
      if (bcSpecific.trim()) {
        body.specificEmails = bcSpecific.split(/[\n,]+/).map((e) => e.trim()).filter(Boolean);
      } else {
        if (bcStatus !== "all") body.status = bcStatus;
        if (bcEmailVerified) body.emailVerified = bcEmailVerified;
        if (bcSearch.trim()) body.search = bcSearch.trim();
      }
      const res = await apiFetch("/admin/broadcast/send", { method: "POST", body: JSON.stringify(body) });
      const data = await res.json();
      if (!res.ok) { setBcError(data.error ?? "Ошибка"); return; }
      setBcResult(data);
      setBcRecipients(null);
    } finally {
      setBcSending(false);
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
          ai_provider: settingsForm.ai_provider,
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
    { id: "users",     label: "Пользователи", icon: <Users className="w-4 h-4" /> },
    { id: "payments",  label: "Платежи",       icon: <CreditCard className="w-4 h-4" /> },
    { id: "promo",     label: "Промо-коды",    icon: <Tag className="w-4 h-4" /> },
    { id: "broadcast", label: "Рассылка",      icon: <Mail className="w-4 h-4" /> },
    { id: "settings",  label: "Настройки",     icon: <Settings className="w-4 h-4" /> },
    { id: "blog",      label: "Блог",           icon: <FileText className="w-4 h-4" /> },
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
          <div className="grid grid-cols-2 lg:grid-cols-3 gap-4">
            {[
              { icon: Users, label: "Всего пользователей", value: stats.total },
              { icon: CreditCard, label: "Активных подписок", value: stats.activeCount },
              { icon: Calendar, label: "Новых за сутки", value: stats.todayCount },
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

        {/* Translation cache stats */}
        {cacheStats && (
          <div className="bg-card border border-white/5 rounded-xl p-4">
            <div className="flex items-center gap-2 text-muted-foreground mb-3">
              <Database className="w-4 h-4" />
              <span className="text-xs font-medium">Кэш переводов</span>
            </div>
            <div className="grid grid-cols-3 gap-4 mb-4">
              <div>
                <div className="text-2xl font-bold">{cacheStats.entries}</div>
                <div className="text-xs text-muted-foreground mt-0.5">записей в кэше</div>
              </div>
              <div>
                <div className="text-2xl font-bold">{cacheStats.hits}</div>
                <div className="text-xs text-muted-foreground mt-0.5">попаданий с запуска</div>
              </div>
              <div>
                <div className="text-2xl font-bold">
                  {cacheStats.totalRequests > 0
                    ? `${Math.round((cacheStats.hits / cacheStats.totalRequests) * 100)}%`
                    : "—"}
                </div>
                <div className="text-xs text-muted-foreground mt-0.5">hit rate (всего)</div>
              </div>
            </div>
            {/* Hit-rate trend sparkline — 5-min buckets, 2-hour rolling window */}
            <div>
              <div className="text-xs text-muted-foreground mb-1.5">
                Тренд hit rate (по 5 мин)
              </div>
              {cacheStats.trend.length === 0 ? (
                <div className="text-xs text-muted-foreground/50 py-2">
                  Данных пока нет — появятся после первых запросов
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={56}>
                  <LineChart data={cacheStats.trend} margin={{ top: 4, right: 4, left: 4, bottom: 4 }}>
                    <ReferenceLine y={50} stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" />
                    <Tooltip
                      content={({ active, payload }) => {
                        if (!active || !payload?.length) return null;
                        const d = payload[0]?.payload as { timestamp: number; hitRate: number | null; hits: number; requests: number };
                        const time = new Date(d.timestamp).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
                        return (
                          <div className="bg-popover border border-white/10 rounded px-2 py-1 text-xs">
                            <div className="text-muted-foreground">{time}</div>
                            <div className="font-medium">
                              {d.hitRate !== null ? `${d.hitRate}%` : "—"} hit rate
                            </div>
                            <div className="text-muted-foreground">{d.hits}/{d.requests} запросов</div>
                          </div>
                        );
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="hitRate"
                      stroke="hsl(var(--primary))"
                      strokeWidth={2}
                      dot={false}
                      connectNulls={false}
                    />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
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

        {/* Promo codes tab */}
        {activeTab === "promo" && (
          <div className="space-y-6 max-w-2xl">
            {/* Create promo code form */}
            <div className="bg-card border border-white/5 rounded-xl p-6 space-y-4">
              <h2 className="font-semibold text-sm">Создать промо-код</h2>
              <form onSubmit={createPromoCode} className="space-y-4">

                {/* Type toggle */}
                <div>
                  <label className="block text-xs font-medium text-muted-foreground mb-1.5">Тип</label>
                  <div className="flex gap-2">
                    {([
                      { value: "discount", label: "Скидка на оплату" },
                      { value: "grant",    label: "Подарочная подписка" },
                    ] as const).map(({ value, label }) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setPromoCreateType(value)}
                        className={`flex-1 py-1.5 px-3 rounded-lg text-xs font-medium border transition-colors ${
                          promoCreateType === value
                            ? "bg-primary/20 border-primary/50 text-primary"
                            : "bg-white/5 border-white/10 text-muted-foreground hover:border-white/20"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-1">
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">Код</label>
                    <input
                      type="text"
                      value={promoCreateCode}
                      onChange={(e) => setPromoCreateCode(e.target.value.toUpperCase())}
                      placeholder="SUMMER50"
                      maxLength={64}
                      required
                      className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm font-mono tracking-widest uppercase outline-none focus:border-primary/50 transition-colors"
                    />
                  </div>

                  {promoCreateType === "discount" ? (
                    <div>
                      <label className="block text-xs font-medium text-muted-foreground mb-1.5">Цена (₽/мес)</label>
                      <input
                        type="number"
                        value={promoCreatePrice}
                        onChange={(e) => setPromoCreatePrice(e.target.value)}
                        placeholder="149"
                        min={1}
                        required
                        className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                      />
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-medium text-muted-foreground mb-1.5">Длительность</label>
                      <div className="flex gap-1.5">
                        {([
                          { value: -1, label: "1 нед" },
                          { value: 1,  label: "1 мес" },
                          { value: 3,  label: "3 мес" },
                          { value: 0,  label: "∞" },
                        ] as const).map(({ value, label }) => (
                          <button
                            key={value}
                            type="button"
                            onClick={() => setPromoCreateGrantMonths(value)}
                            className={`flex-1 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                              promoCreateGrantMonths === value
                                ? "bg-violet-500/20 border-violet-500/50 text-violet-300"
                                : "bg-white/5 border-white/10 text-muted-foreground hover:border-white/20"
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">Лимит использований</label>
                    <input
                      type="number"
                      value={promoCreateMaxUses}
                      onChange={(e) => setPromoCreateMaxUses(e.target.value)}
                      placeholder="∞ без лимита"
                      min={1}
                      className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                    />
                  </div>
                </div>

                {promoCreateError && <p className="text-xs text-red-400">{promoCreateError}</p>}

                <button
                  type="submit"
                  disabled={promoCreating}
                  className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground text-sm font-medium rounded-lg hover:bg-primary/90 disabled:opacity-50 transition-colors"
                >
                  {promoCreating ? (
                    <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                  ) : promoCreateSuccess ? (
                    <><Check className="w-4 h-4" /> Создан</>
                  ) : (
                    "Создать"
                  )}
                </button>
              </form>
            </div>

            {/* Promo codes list */}
            <div className="bg-card border border-white/5 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-white/5 flex items-center justify-between">
                <span className="text-sm text-muted-foreground">
                  {promoCodes.length > 0 ? `${promoCodes.length} кодов` : "Нет промо-кодов"}
                </span>
                <button
                  onClick={loadPromoCodes}
                  disabled={promoLoading}
                  className="p-1.5 rounded hover:bg-white/10 disabled:opacity-50 transition-colors text-muted-foreground"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${promoLoading ? "animate-spin" : ""}`} />
                </button>
              </div>

              {promoLoading && promoCodes.length === 0 ? (
                <div className="flex items-center justify-center py-12">
                  <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                </div>
              ) : promoCodes.length === 0 ? (
                <div className="text-center py-12 text-muted-foreground text-sm">Промо-коды ещё не созданы</div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="text-left text-xs text-muted-foreground border-b border-white/5">
                        <th className="px-4 py-2.5 font-medium">Код</th>
                        <th className="px-4 py-2.5 font-medium">Тип / Условие</th>
                        <th className="px-4 py-2.5 font-medium">Использований</th>
                        <th className="px-4 py-2.5 font-medium">Статус</th>
                        <th className="px-4 py-2.5 font-medium">Создан</th>
                        <th className="px-4 py-2.5" />
                      </tr>
                    </thead>
                    <tbody>
                      {promoCodes.map((pc) => (
                        <tr key={pc.id} className="border-b border-white/5 last:border-0 hover:bg-white/2 transition-colors">
                          <td className="px-4 py-3">
                            <span className="font-mono text-sm font-semibold tracking-widest">{pc.code}</span>
                          </td>
                          <td className="px-4 py-3">
                            {pc.grantMonths !== null ? (
                              <span className="inline-flex items-center gap-1 text-xs font-medium px-2 py-0.5 rounded-full bg-violet-500/10 text-violet-300 border border-violet-500/20">
                                {pc.grantMonths === -1 ? "1 неделя" : pc.grantMonths === 0 ? "Бессрочно" : pc.grantMonths === 1 ? "1 месяц" : `${pc.grantMonths} месяца`}
                              </span>
                            ) : (
                              <span className="text-sm font-medium">{pc.discountPriceRub} ₽/мес</span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">
                            {pc.usesCount}
                            {pc.maxUses !== null && (
                              <span className="text-foreground"> / {pc.maxUses}</span>
                            )}
                            {pc.maxUses === null && <span className="text-xs ml-1">∞</span>}
                          </td>
                          <td className="px-4 py-3">
                            {pc.isActive ? (
                              <span className="text-xs font-medium px-2 py-0.5 rounded-full border bg-emerald-500/10 text-emerald-400 border-emerald-500/20">
                                Активен
                              </span>
                            ) : (
                              <span className="text-xs font-medium px-2 py-0.5 rounded-full border bg-white/5 text-muted-foreground border-white/10">
                                Отключён
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-3 text-muted-foreground">{formatDate(pc.createdAt)}</td>
                          <td className="px-4 py-3 text-right">
                            <div className="flex items-center justify-end gap-3">
                              <button
                                onClick={() => togglePromoCode(pc.id, !pc.isActive)}
                                disabled={promoToggling === pc.id || promoDeleting === pc.id}
                                className={`text-xs transition-colors disabled:opacity-50 ${
                                  pc.isActive
                                    ? "text-amber-400 hover:text-amber-300"
                                    : "text-emerald-400 hover:text-emerald-300"
                                }`}
                              >
                                {promoToggling === pc.id ? "..." : pc.isActive ? "Отключить" : "Включить"}
                              </button>

                              {promoDeleteConfirm === pc.id ? (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    onClick={() => deletePromoCode(pc.id)}
                                    disabled={promoDeleting === pc.id}
                                    className="text-xs text-red-400 hover:text-red-300 transition-colors disabled:opacity-50"
                                  >
                                    {promoDeleting === pc.id ? "..." : "Да, удалить"}
                                  </button>
                                  <span className="text-white/20">·</span>
                                  <button
                                    onClick={() => setPromoDeleteConfirm(null)}
                                    className="text-xs text-muted-foreground hover:text-foreground transition-colors"
                                  >
                                    Отмена
                                  </button>
                                </div>
                              ) : (
                                <button
                                  onClick={() => setPromoDeleteConfirm(pc.id)}
                                  disabled={promoDeleting === pc.id}
                                  className="text-xs text-red-400/60 hover:text-red-400 transition-colors disabled:opacity-50"
                                >
                                  Удалить
                                </button>
                              )}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Broadcast tab */}
        {activeTab === "broadcast" && (
          <div className="space-y-5 max-w-2xl">

            {/* Filters card */}
            <div className="bg-card border border-white/5 rounded-xl p-6 space-y-4">
              <h2 className="font-semibold text-sm flex items-center gap-2">
                <Users className="w-4 h-4 text-muted-foreground" />
                Получатели
              </h2>

              {/* Specific emails override */}
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">
                  Конкретные адреса (через запятую или с новой строки)
                  <span className="ml-2 text-white/20">— если указаны, фильтры ниже игнорируются</span>
                </label>
                <textarea
                  value={bcSpecific}
                  onChange={(e) => { setBcSpecific(e.target.value); setBcRecipients(null); }}
                  rows={3}
                  placeholder={"user@example.com, another@example.com"}
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors resize-none font-mono"
                />
              </div>

              {/* Divider */}
              <div className="flex items-center gap-3">
                <div className="flex-1 h-px bg-white/5" />
                <span className="text-xs text-muted-foreground">или по фильтрам</span>
                <div className="flex-1 h-px bg-white/5" />
              </div>

              {/* Status filter */}
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">Статус подписки</label>
                <div className="flex flex-wrap gap-2">
                  {([
                    { v: "all",     l: "Все" },
                    { v: "free",    l: "Бесплатные" },
                    { v: "active",  l: "Активные" },
                    { v: "expired", l: "Истекшие" },
                    { v: "trial",   l: "Триал" },
                  ] as const).map(({ v, l }) => (
                    <button
                      key={v}
                      onClick={() => { setBcStatus(v); setBcRecipients(null); }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        bcStatus === v
                          ? "bg-primary/20 border-primary text-primary"
                          : "bg-white/5 border-white/10 text-muted-foreground hover:border-white/20"
                      }`}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>

              {/* Verified filter */}
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">Email подтверждён</label>
                <div className="flex gap-2">
                  {([
                    { v: "",      l: "Не важно" },
                    { v: "true",  l: "Подтверждён" },
                    { v: "false", l: "Не подтверждён" },
                  ] as const).map(({ v, l }) => (
                    <button
                      key={v}
                      onClick={() => { setBcEmailVerified(v); setBcRecipients(null); }}
                      className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                        bcEmailVerified === v
                          ? "bg-primary/20 border-primary text-primary"
                          : "bg-white/5 border-white/10 text-muted-foreground hover:border-white/20"
                      }`}
                    >
                      {l}
                    </button>
                  ))}
                </div>
              </div>

              {/* Search */}
              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">Поиск по email или имени</label>
                <input
                  type="text"
                  value={bcSearch}
                  onChange={(e) => { setBcSearch(e.target.value); setBcRecipients(null); }}
                  placeholder="@gmail.com, Иван..."
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                />
              </div>

              <button
                onClick={previewBroadcast}
                disabled={bcPreviewing}
                className="flex items-center gap-2 px-4 py-2 bg-white/5 border border-white/10 text-sm font-medium rounded-lg hover:bg-white/10 disabled:opacity-50 transition-colors"
              >
                {bcPreviewing ? (
                  <div className="w-4 h-4 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
                Предпросмотр получателей
              </button>

              {/* Recipient list */}
              {bcRecipients !== null && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between">
                    <span className="text-xs text-muted-foreground">
                      {bcRecipients.length === 0
                        ? "Нет получателей"
                        : `${bcRecipients.length} получател${bcRecipients.length === 1 ? "ь" : bcRecipients.length < 5 ? "я" : "ей"}${bcCapped ? " (лимит 200)" : ""}`}
                    </span>
                  </div>
                  {bcRecipients.length > 0 && (
                    <div className="max-h-40 overflow-y-auto rounded-lg border border-white/5 divide-y divide-white/5">
                      {bcRecipients.map((r) => (
                        <div key={r.id} className="flex items-center justify-between px-3 py-2">
                          <span className="text-sm text-muted-foreground truncate">{r.email}</span>
                          <StatusBadge status={r.subscriptionStatus} />
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Compose card */}
            <div className="bg-card border border-white/5 rounded-xl p-6 space-y-4">
              <h2 className="font-semibold text-sm flex items-center gap-2">
                <Mail className="w-4 h-4 text-muted-foreground" />
                Письмо
              </h2>

              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">Тема письма</label>
                <input
                  type="text"
                  value={bcSubject}
                  onChange={(e) => setBcSubject(e.target.value)}
                  placeholder="Новые возможности ZiPromt 🚀"
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                />
              </div>

              <div>
                <label className="block text-xs font-medium text-muted-foreground mb-1.5">
                  Текст письма
                  <span className="ml-2 font-normal text-white/30">{'{{firstName}}'} заменяется на имя получателя</span>
                </label>
                <textarea
                  value={bcBody}
                  onChange={(e) => setBcBody(e.target.value)}
                  rows={8}
                  placeholder={"Привет, {{firstName}}!\n\nМы подготовили для вас кое-что интересное...\n\nС уважением,\nКоманда ZiPromt"}
                  className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors resize-y leading-relaxed"
                />
                <p className="mt-1 text-xs text-muted-foreground/50">Письмо отправляется в фирменном шаблоне ZiPromt. Абзацы разделяются пустой строкой.</p>
              </div>

              {bcError && <div className="text-sm text-red-400 bg-red-500/5 border border-red-500/20 rounded-lg px-3 py-2">{bcError}</div>}

              {bcResult && (
                <div className={`rounded-lg px-4 py-3 border text-sm space-y-1 ${
                  bcResult.failed === 0
                    ? "bg-emerald-500/5 border-emerald-500/20 text-emerald-400"
                    : "bg-yellow-500/5 border-yellow-500/20 text-yellow-400"
                }`}>
                  <div className="font-semibold flex items-center gap-2">
                    <Check className="w-4 h-4" />
                    Отправлено: {bcResult.sent} из {bcResult.sent + bcResult.failed}
                  </div>
                  {bcResult.failed > 0 && (
                    <div className="text-xs text-red-400 space-y-0.5 pt-1">
                      {bcResult.errors.map((e) => (
                        <div key={e.email}>{e.email}: {e.error}</div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {!bcConfirm ? (
                <button
                  onClick={() => {
                    setBcError("");
                    setBcResult(null);
                    if (!bcSubject.trim() || !bcBody.trim()) {
                      setBcError("Заполните тему и текст письма");
                      return;
                    }
                    if (!bcRecipients || bcRecipients.length === 0) {
                      setBcError("Сначала выполните предпросмотр получателей");
                      return;
                    }
                    setBcConfirm(true);
                  }}
                  className="flex items-center gap-2 px-4 py-2 bg-primary text-primary-foreground text-sm font-semibold rounded-lg hover:bg-primary/90 transition-colors"
                >
                  <Send className="w-4 h-4" />
                  Отправить рассылку
                </button>
              ) : (
                <div className="bg-yellow-500/5 border border-yellow-500/20 rounded-lg px-4 py-3 space-y-3">
                  <p className="text-sm text-yellow-300 font-medium">
                    Подтвердите отправку письма «{bcSubject}» для {bcRecipients?.length ?? 0} получателей
                  </p>
                  <div className="flex gap-2">
                    <button
                      onClick={() => setBcConfirm(false)}
                      className="flex-1 py-1.5 rounded-lg bg-white/5 border border-white/10 text-xs text-muted-foreground hover:bg-white/10 transition-colors"
                    >
                      Отмена
                    </button>
                    <button
                      onClick={sendBroadcast}
                      disabled={bcSending}
                      className="flex-1 py-1.5 rounded-lg bg-primary text-primary-foreground text-xs font-semibold hover:bg-primary/90 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5"
                    >
                      {bcSending ? (
                        <>
                          <div className="w-3.5 h-3.5 border-2 border-white border-t-transparent rounded-full animate-spin" />
                          Отправляем...
                        </>
                      ) : (
                        <><Send className="w-3.5 h-3.5" /> Да, отправить</>
                      )}
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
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

              {/* AI Provider */}
              <div>
                <label className="block text-sm font-medium text-muted-foreground mb-1.5">
                  Нейросеть для оптимизации
                </label>
                <div className="flex gap-2">
                  {([
                    { value: "deepseek", label: "DeepSeek", sub: "deepseek-chat" },
                    { value: "qwen3",    label: "Qwen3",    sub: "qwen3.5-flash" },
                  ] as const).map(({ value, label, sub }) => (
                    <button
                      key={value}
                      type="button"
                      onClick={() => setSettingsForm((p) => ({ ...p, ai_provider: value }))}
                      className={`flex-1 py-2 px-3 rounded-lg border text-left transition-colors ${
                        settingsForm.ai_provider === value
                          ? "bg-primary/15 border-primary text-foreground"
                          : "bg-white/5 border-white/10 text-muted-foreground hover:border-white/20"
                      }`}
                    >
                      <div className="text-sm font-medium">{label}</div>
                      <div className="text-[11px] opacity-60 mt-0.5">{sub}</div>
                    </button>
                  ))}
                </div>

                {/* Optimize status */}
                <div className="mt-3 rounded-lg border border-white/5 bg-white/[0.03] px-3 py-2.5">
                  <div className="text-[10px] font-semibold text-muted-foreground uppercase tracking-widest mb-2">
                    Текущий статус
                  </div>
                  {optimizeStatus === null ? (
                    <div className="text-xs text-muted-foreground">Загрузка…</div>
                  ) : optimizeStatus.lastUsed === null ? (
                    <div className="text-xs text-muted-foreground">Нет данных — переводов ещё не было</div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className={`w-2 h-2 rounded-full shrink-0 ${
                        !optimizeStatus.isFallback
                          ? "bg-green-500"
                          : optimizeStatus.lastUsed === "fast_optimize"
                          ? "bg-red-500"
                          : optimizeStatus.lastUsed === "google_translate"
                          ? "bg-orange-400"
                          : "bg-yellow-400"
                      }`} />
                      <span className="text-xs">
                        <span className="text-foreground font-medium">{
                          optimizeStatus.lastUsed === "deepseek"         ? "DeepSeek" :
                          optimizeStatus.lastUsed === "qwen3"            ? "Qwen3" :
                          optimizeStatus.lastUsed === "google_translate" ? "Google Translate" :
                                                                           "Быстрая оптимизация"
                        }</span>
                        {optimizeStatus.isFallback && (
                          <span className="text-muted-foreground ml-1">(резервный)</span>
                        )}
                        {optimizeStatus.lastUsedAt !== null && (
                          <span className="text-muted-foreground ml-2">· {fmtAgo(optimizeStatus.lastUsedAt)}</span>
                        )}
                      </span>
                    </div>
                  )}
                </div>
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

        {/* Blog tab */}
        {activeTab === "blog" && (
          <div className="space-y-4">
            {blogView === "list" ? (
              <>
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold">Записи блога</h2>
                  <button
                    onClick={() => { setEditingPost(null); setBlogForm({ title: "", slug: "", excerpt: "", content: "", coverImage: "", published: false }); setBlogView("editor"); setBlogError(""); }}
                    className="flex items-center gap-1.5 h-8 px-3 rounded-lg bg-primary text-primary-foreground text-xs font-medium hover:brightness-110 transition-all"
                  >
                    <Plus className="w-3.5 h-3.5" /> Новая запись
                  </button>
                </div>

                {blogLoading ? (
                  <div className="flex items-center justify-center py-12">
                    <div className="w-5 h-5 border-2 border-primary border-t-transparent rounded-full animate-spin" />
                  </div>
                ) : blogPosts.length === 0 ? (
                  <div className="text-center py-12 text-muted-foreground text-sm">Пока нет записей</div>
                ) : (
                  <div className="space-y-2">
                    {blogPosts.map(post => (
                      <div key={post.id} className="flex items-center gap-3 bg-card border border-white/5 rounded-xl px-4 py-3">
                        {post.coverImage && (
                          <img src={post.coverImage} alt="" className="w-14 h-10 rounded-lg object-cover shrink-0" />
                        )}
                        <div className="flex-1 min-w-0">
                          <div className="text-sm font-medium truncate">{post.title}</div>
                          <div className="text-xs text-muted-foreground font-mono mt-0.5">/blog/{post.slug}</div>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <span className={`text-xs px-2 py-0.5 rounded-full border ${post.published ? "bg-emerald-500/10 text-emerald-400 border-emerald-500/20" : "bg-white/5 text-muted-foreground border-white/10"}`}>
                            {post.published ? "Опубликовано" : "Черновик"}
                          </span>
                          <button
                            onClick={() => { setEditingPost(post); setBlogForm({ title: post.title, slug: post.slug, excerpt: post.excerpt ?? "", content: post.content, coverImage: post.coverImage ?? "", published: post.published }); setBlogView("editor"); setBlogError(""); }}
                            className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-foreground hover:bg-white/8 transition-colors"
                            title="Редактировать"
                          >
                            <Eye className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setBlogDeleteId(post.id)}
                            className="w-7 h-7 rounded-lg flex items-center justify-center text-muted-foreground hover:text-red-400 hover:bg-red-400/10 transition-colors"
                            title="Удалить"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {blogDeleteId && (
                  <div className="fixed inset-0 bg-black/70 backdrop-blur-sm flex items-center justify-center z-50 p-4">
                    <div className="bg-[#0d0d1a] border border-white/10 rounded-2xl p-6 max-w-sm w-full space-y-4">
                      <p className="text-sm">Удалить запись навсегда?</p>
                      <div className="flex gap-2">
                        <button onClick={() => setBlogDeleteId(null)} className="flex-1 py-2 rounded-lg bg-white/5 border border-white/10 text-sm text-muted-foreground hover:bg-white/10 transition-colors">Отмена</button>
                        <button onClick={() => handleBlogDelete(blogDeleteId)} className="flex-1 py-2 rounded-lg bg-red-500/20 border border-red-500/30 text-red-400 text-sm hover:bg-red-500/30 transition-colors">Удалить</button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            ) : (
              <div className="max-w-2xl space-y-4">
                <div className="flex items-center gap-3">
                  <button onClick={() => { setBlogView("list"); setBlogError(""); }} className="flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground transition-colors">
                    <ChevronLeft className="w-4 h-4" /> Назад
                  </button>
                  <h2 className="text-sm font-semibold">{editingPost ? "Редактировать запись" : "Новая запись"}</h2>
                </div>

                <div className="space-y-3">
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">Заголовок</label>
                    <input
                      value={blogForm.title}
                      onChange={e => { const t = e.target.value; setBlogForm(p => ({ ...p, title: t, slug: editingPost ? p.slug : slugify(t) })); }}
                      placeholder="Как сэкономить 70% токенов в ChatGPT"
                      maxLength={500}
                      className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">Slug (URL)</label>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-muted-foreground shrink-0">/blog/</span>
                      <input
                        value={blogForm.slug}
                        onChange={e => setBlogForm(p => ({ ...p, slug: e.target.value }))}
                        placeholder="kak-sekonomit-tokeny"
                        maxLength={255}
                        className="flex-1 bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm font-mono outline-none focus:border-primary/50 transition-colors"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">Краткое описание</label>
                    <textarea
                      value={blogForm.excerpt}
                      onChange={e => setBlogForm(p => ({ ...p, excerpt: e.target.value }))}
                      placeholder="Одно-два предложения, которые видно в списке статей"
                      maxLength={500}
                      rows={2}
                      className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors resize-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">Обложка (URL изображения)</label>
                    <input
                      value={blogForm.coverImage}
                      onChange={e => setBlogForm(p => ({ ...p, coverImage: e.target.value }))}
                      placeholder="https://..."
                      className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm outline-none focus:border-primary/50 transition-colors"
                    />
                    {blogForm.coverImage && (
                      <img src={blogForm.coverImage} alt="" onError={e => (e.currentTarget.style.display = "none")} className="mt-2 rounded-xl object-cover w-full max-h-40" />
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-muted-foreground mb-1.5">Содержание (Markdown)</label>
                    <textarea
                      value={blogForm.content}
                      onChange={e => setBlogForm(p => ({ ...p, content: e.target.value }))}
                      placeholder={"# Заголовок\n\nТекст статьи. Поддерживается **markdown**.\n\n![Иллюстрация](https://...)"}
                      rows={18}
                      className="w-full bg-white/5 border border-white/10 rounded-lg px-3 py-2 text-sm font-mono outline-none focus:border-primary/50 transition-colors resize-y"
                    />
                  </div>
                  <div className="flex items-center gap-3">
                    <button
                      onClick={() => setBlogForm(p => ({ ...p, published: !p.published }))}
                      className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${blogForm.published ? "bg-primary" : "bg-white/15"}`}
                    >
                      <span className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${blogForm.published ? "translate-x-4" : "translate-x-0.5"}`} />
                    </button>
                    <span className="text-sm text-muted-foreground">{blogForm.published ? "Опубликовано" : "Черновик"}</span>
                  </div>
                  {blogError && <p className="text-xs text-red-400 bg-red-400/10 border border-red-400/20 rounded-lg px-3 py-2">{blogError}</p>}
                  <div className="flex gap-2 pt-2">
                    <button onClick={() => { setBlogView("list"); setBlogError(""); }} className="flex-1 py-2 rounded-lg bg-white/5 border border-white/10 text-sm text-muted-foreground hover:bg-white/10 transition-colors">
                      Отмена
                    </button>
                    <button
                      onClick={handleBlogSave}
                      disabled={blogSaving || !blogForm.title.trim() || !blogForm.slug.trim()}
                      className="flex-1 py-2 rounded-lg bg-primary text-primary-foreground text-sm font-semibold hover:brightness-110 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2"
                    >
                      {blogSaving
                        ? <div className="w-4 h-4 border-2 border-white border-t-transparent rounded-full animate-spin" />
                        : <><Check className="w-4 h-4" /> Сохранить</>}
                    </button>
                  </div>
                </div>
              </div>
            )}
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
                      { label: "Использован промо-код", value: detail.user.usedPromoCode
                        ? <span className="font-mono text-[11px] bg-violet-500/15 text-violet-300 border border-violet-500/30 px-1.5 py-0.5 rounded">{detail.user.usedPromoCode}</span>
                        : "—" },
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
                          {p.promoCode && (
                            <div className="flex items-center gap-1 mt-0.5">
                              <Tag className="w-3 h-3 text-violet-400 shrink-0" />
                              <span className="font-mono text-[10px] bg-violet-500/15 text-violet-300 border border-violet-500/30 px-1.5 py-0.5 rounded">{p.promoCode}</span>
                            </div>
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
