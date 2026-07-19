import { useState } from "react";
import { useLocation } from "wouter";
import { Zap } from "lucide-react";
import { apiFetch } from "@/lib/api";

export default function ResetPassword() {
  const [, setLocation] = useLocation();
  const token = new URLSearchParams(window.location.search).get("token") ?? "";

  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");

    if (password.length < 8) {
      setError("Пароль должен быть не менее 8 символов");
      return;
    }
    if (password !== confirm) {
      setError("Пароли не совпадают");
      return;
    }

    setLoading(true);
    try {
      const res = await apiFetch("/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        setError(data.error ?? "Ошибка сброса пароля");
        return;
      }
      setDone(true);
    } catch {
      setError("Ошибка соединения. Попробуйте позже.");
    } finally {
      setLoading(false);
    }
  }

  if (!token) {
    return (
      <div className="min-h-screen bg-background text-foreground flex items-center justify-center px-4">
        <div className="w-full max-w-md">
          <div className="bg-card border border-white/5 rounded-2xl p-8 text-center space-y-3">
            <h1 className="text-xl font-bold">Недействительная ссылка</h1>
            <p className="text-muted-foreground text-sm">
              Ссылка для сброса пароля недействительна или устарела.
            </p>
            <a href="/forgot-password" className="inline-block text-sm text-primary hover:underline font-medium">
              Запросить новую ссылку
            </a>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background text-foreground flex items-center justify-center px-4">
      <div className="w-full max-w-md">
        <a href="/" className="flex items-center gap-2 justify-center mb-8 group">
          <div className="w-8 h-8 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center">
            <Zap className="w-4 h-4 text-primary" />
          </div>
          <span className="font-bold tracking-tight text-lg">ZiPromt</span>
        </a>

        <div className="bg-card border border-white/5 rounded-2xl p-8">
          {done ? (
            <div className="text-center space-y-3">
              <div className="w-12 h-12 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center mx-auto">
                <Zap className="w-5 h-5 text-primary" />
              </div>
              <h1 className="text-xl font-bold">Пароль изменён</h1>
              <p className="text-muted-foreground text-sm">
                Новый пароль успешно сохранён. Теперь можете войти.
              </p>
              <button
                onClick={() => setLocation("/login")}
                className="inline-block mt-2 text-sm text-primary hover:underline font-medium"
              >
                Войти в аккаунт
              </button>
            </div>
          ) : (
            <>
              <h1 className="text-2xl font-bold mb-2">Новый пароль</h1>
              <p className="text-muted-foreground text-sm mb-6">
                Придумайте новый пароль — не менее 8 символов.
              </p>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium mb-1.5">Новый пароль</label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={password}
                    onChange={e => setPassword(e.target.value)}
                    required
                    minLength={8}
                    className="w-full h-11 px-4 rounded-lg bg-background border border-white/10 text-sm focus:outline-none focus:border-primary/60 transition-colors"
                    placeholder="Минимум 8 символов"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium mb-1.5">Повторите пароль</label>
                  <input
                    type="password"
                    autoComplete="new-password"
                    value={confirm}
                    onChange={e => setConfirm(e.target.value)}
                    required
                    className="w-full h-11 px-4 rounded-lg bg-background border border-white/10 text-sm focus:outline-none focus:border-primary/60 transition-colors"
                    placeholder="••••••••"
                  />
                </div>

                {error && (
                  <p className="text-sm text-red-400 bg-red-400/10 border border-red-400/20 rounded-lg px-4 py-2.5">{error}</p>
                )}

                <button
                  type="submit"
                  disabled={loading}
                  className="w-full h-11 rounded-lg bg-primary text-primary-foreground font-semibold text-sm hover:brightness-110 transition-all disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {loading ? "Сохраняем..." : "Сохранить пароль"}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
