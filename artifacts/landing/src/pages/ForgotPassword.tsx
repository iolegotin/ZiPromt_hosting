import { useState } from "react";
import { Zap } from "lucide-react";
import { apiFetch } from "@/lib/api";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [sent, setSent] = useState(false);
  const [error, setError] = useState("");

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      const res = await apiFetch("/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ email }),
      });
      if (!res.ok) {
        const data = await res.json();
        setError(data.error ?? "Ошибка отправки");
        return;
      }
      setSent(true);
    } catch {
      setError("Ошибка соединения. Попробуйте позже.");
    } finally {
      setLoading(false);
    }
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
          {sent ? (
            <div className="text-center space-y-3">
              <div className="w-12 h-12 rounded-full bg-primary/10 border border-primary/20 flex items-center justify-center mx-auto">
                <Zap className="w-5 h-5 text-primary" />
              </div>
              <h1 className="text-xl font-bold">Письмо отправлено</h1>
              <p className="text-muted-foreground text-sm leading-relaxed">
                Если аккаунт с адресом <span className="text-foreground font-medium">{email}</span> существует,
                на него придёт письмо со ссылкой для сброса пароля.
              </p>
              <p className="text-muted-foreground text-sm">Ссылка действительна 1 час.</p>
              <a
                href="/login"
                className="inline-block mt-2 text-sm text-primary hover:underline font-medium"
              >
                Вернуться к входу
              </a>
            </div>
          ) : (
            <>
              <h1 className="text-2xl font-bold mb-2">Сброс пароля</h1>
              <p className="text-muted-foreground text-sm mb-6">
                Введите email — мы отправим ссылку для создания нового пароля.
              </p>

              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium mb-1.5">Email</label>
                  <input
                    type="email"
                    autoComplete="email"
                    value={email}
                    onChange={e => setEmail(e.target.value)}
                    required
                    className="w-full h-11 px-4 rounded-lg bg-background border border-white/10 text-sm focus:outline-none focus:border-primary/60 transition-colors"
                    placeholder="you@example.com"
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
                  {loading ? "Отправляем..." : "Отправить ссылку"}
                </button>
              </form>

              <p className="text-center text-sm text-muted-foreground mt-6">
                Вспомнили пароль?{" "}
                <a href="/login" className="text-primary hover:underline font-medium">
                  Войти
                </a>
              </p>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
