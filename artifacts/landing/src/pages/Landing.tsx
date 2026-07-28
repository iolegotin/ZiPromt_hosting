import { useState, useEffect, useRef } from "react";
import { useAuth } from "@/hooks/useAuth";
import { motion, animate, useInView, type Variants } from "framer-motion";
import { Link } from "wouter";
import {
  ArrowRight,
  Sparkles,
  Zap,
  Check,
  ChevronRight,
  Clock,
  Coins,
  Copy,
  Brain,
  BookOpen,
} from "lucide-react";

const FADE_UP: Variants = {
  hidden: { opacity: 0, y: 30 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.6, ease: "easeOut" } }
};

const STAGGER: Variants = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: { staggerChildren: 0.12 }
  }
};

// ── Token density (mirrors dashboard constants) ───────────────────────────────
const CHARS_PER_TOKEN_RU = 2;
const CHARS_PER_TOKEN_EN = 4;

function fmtBig(n: number): string {
  if (n >= 1_000_000_000) return (n / 1_000_000_000).toFixed(1) + " млрд";
  if (n >= 1_000_000)     return (n / 1_000_000).toFixed(1) + " млн";
  if (n >= 1_000)         return (n / 1_000).toFixed(0) + " тыс";
  return n.toLocaleString("ru-RU");
}

// Animated number that counts up from 0 to `to` once it enters the viewport.
function CountUp({ to, suffix = "", className = "" }: { to: number; suffix?: string; className?: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true, margin: "0px 0px -80px 0px" });
  const [display, setDisplay] = useState("0");

  useEffect(() => {
    if (!inView) return;
    const ctrl = animate(0, to, {
      duration: 2.2,
      ease: [0.16, 1, 0.3, 1], // expo-out feel
      onUpdate(v) {
        setDisplay(fmtBig(Math.round(v)));
      },
    });
    return () => ctrl.stop();
  }, [inView, to]);

  return <span ref={ref} className={className}>{display}{suffix}</span>;
}

const PLATFORMS = [
  { name: "ChatGPT",    domain: "chatgpt.com" },
  { name: "Claude",     domain: "claude.ai" },
  { name: "Gemini",     domain: "gemini.google.com" },
  { name: "Perplexity", domain: "perplexity.ai" },
  { name: "Mistral",    domain: "chat.mistral.ai" },
  { name: "Grok",       domain: "x.ai" },
  { name: "DeepSeek",   domain: "chat.deepseek.com" },
  { name: "Copilot",    domain: "copilot.microsoft.com" },
  { name: "Kimi",       domain: "kimi.ai" },
  { name: "Phind",      domain: "phind.com" },
  { name: "Groq",       domain: "groq.com" },
  { name: "Meta AI",    domain: "meta.ai" },
  { name: "Character",  domain: "character.ai" },
  { name: "Poe",        domain: "poe.com" },
  { name: "You.com",    domain: "you.com" },
  { name: "Replit AI",  domain: "replit.com" },
];

export default function Landing() {
  const { isAuthenticated } = useAuth();
  const [price, setPrice] = useState("299");
  const [basePrice, setBasePrice] = useState("290");
  const [priceAnnual, setPriceAnnual] = useState("2990");
  const [pricePerMonth, setPricePerMonth] = useState("249");

  interface GlobalStats { totalCharsInput: number; totalCharsOutput: number; totalTranslations: number; }
  const [globalStats, setGlobalStats] = useState<GlobalStats | null>(null);

  useEffect(() => {
    fetch("/api/settings/public")
      .then((r) => r.json())
      .then((d) => {
        if (d.subscriptionPriceRub) setPrice(d.subscriptionPriceRub);
        if (d.subscriptionBasePriceRub) setBasePrice(d.subscriptionBasePriceRub);
        if (d.subscriptionPriceAnnualRub) setPriceAnnual(d.subscriptionPriceAnnualRub);
        if (d.subscriptionPricePerMonthAnnualRub) setPricePerMonth(d.subscriptionPricePerMonthAnnualRub);
      })
      .catch(() => {});

    fetch("/api/stats/global")
      .then((r) => r.json())
      .then((d: GlobalStats) => setGlobalStats(d))
      .catch(() => {});
  }, []);

  const isPromo = Number(price) < Number(basePrice);

  return (
    <div className="min-h-screen bg-background text-foreground overflow-x-hidden selection:bg-primary/30 selection:text-primary">

      {/* Navigation */}
      <nav className="fixed top-0 left-0 right-0 z-50 border-b border-white/5 bg-background/80 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 md:px-6 h-14 md:h-16 flex items-center justify-between gap-2">
          {/* Logo */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-8 h-8 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center">
              <Zap className="w-4 h-4 text-primary" />
            </div>
            <span className="font-bold tracking-tight text-lg">ZiPromt</span>
          </div>

          {/* Desktop nav links — only at lg+ */}
          <div className="hidden lg:flex items-center gap-8 text-sm font-medium text-muted-foreground">
            <a href="#how-it-works" className="hover:text-foreground transition-colors whitespace-nowrap">Как работает</a>
            <a href="#features" className="hover:text-foreground transition-colors whitespace-nowrap">Возможности</a>
            <a href="#pricing" className="hover:text-foreground transition-colors whitespace-nowrap">Цены</a>
            <a href="https://chromewebstore.google.com/detail/zipromt/dbemnjgnkmgnmoelhofgmmlcnpejgjan?hl=ru" target="_blank" rel="noopener noreferrer" className="hover:text-foreground transition-colors whitespace-nowrap">Расширение</a>
            <a href="https://t.me/zipromt?direct" target="_blank" rel="noopener noreferrer" className="hover:text-foreground transition-colors whitespace-nowrap">Поддержка</a>
            <Link href="/blog" className="flex items-center gap-1.5 text-primary hover:text-primary/80 transition-colors whitespace-nowrap font-semibold">
              <BookOpen className="w-3.5 h-3.5" />
              Блог
            </Link>
          </div>

          {/* CTA buttons */}
          <div className="flex items-center gap-2 lg:gap-3 shrink-0">
            <a
              href={isAuthenticated ? "/dashboard" : "/login"}
              className="h-9 px-3 lg:px-4 rounded text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors flex items-center whitespace-nowrap"
            >
              {isAuthenticated ? (
                <>
                  <span className="hidden md:inline">Личный кабинет</span>
                  <span className="md:hidden">ЛК</span>
                </>
              ) : "Войти"}
            </a>
            <a
              href="/register"
              data-testid="button-nav-cta"
              className="h-9 px-3 lg:px-5 rounded bg-primary text-primary-foreground font-semibold text-sm hover:brightness-110 transition-all flex items-center gap-1.5 whitespace-nowrap"
            >
              <span className="hidden sm:inline">Попробовать бесплатно</span>
              <span className="sm:hidden">Попробовать</span>
              <ArrowRight className="w-4 h-4 hidden sm:block" />
            </a>
          </div>
        </div>
      </nav>

      {/* Hero */}
      <section className="relative pt-32 pb-20 md:pt-48 md:pb-32 px-6">
        <div className="absolute inset-0 z-0 opacity-20 pointer-events-none">
          <picture>
            <source srcSet="/hero-bg.webp" type="image/webp" />
            <img src="/hero-bg.png" alt="" className="w-full h-full object-cover mix-blend-screen" fetchPriority="high" />
          </picture>
          <div className="absolute inset-0 bg-gradient-to-b from-background/0 via-background/70 to-background" />
        </div>

        <div className="max-w-4xl mx-auto relative z-10 text-center">
          <motion.div
            initial="hidden" animate="visible" variants={STAGGER}
            className="flex flex-col items-center"
          >
            <motion.div
              variants={FADE_UP}
              className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-xs font-mono mb-8 uppercase tracking-wider"
            >
              <span className="w-2 h-2 rounded-full bg-primary animate-pulse" />
              Мгновенный перевод и улучшение промтов
            </motion.div>

            <motion.h1
              variants={FADE_UP}
              className="text-5xl md:text-7xl lg:text-8xl font-bold tracking-tighter leading-[1.1] mb-6"
            >
              <span className="text-gradient">Выжми<br />из AI-подписки</span>
              <br />
              все соки
            </motion.h1>

            <motion.p
              variants={FADE_UP}
              className="text-lg md:text-xl text-muted-foreground max-w-2xl mb-10 leading-relaxed"
            >
              ZiPromt экономит до 70% токенов, вмещая в 3 раза больше текста в контекстное окно. Оптимизация промта в один клик — прямо в чате.
            </motion.p>

            <motion.div variants={FADE_UP}>
              <a
                href="/register"
                data-testid="button-hero-primary"
                className="h-14 px-8 rounded-lg bg-primary text-primary-foreground font-bold text-base hover:brightness-110 transition-all flex items-center gap-2 shadow-[0_0_40px_-10px_rgba(0,240,255,0.4)]"
              >
                Попробовать бесплатно
                <Zap className="w-5 h-5 fill-current" />
              </a>
            </motion.div>

            <motion.p variants={FADE_UP} className="mt-4 text-xs text-muted-foreground">
              Карта не нужна.{" "}
              <a
                href="https://chromewebstore.google.com/detail/zipromt/dbemnjgnkmgnmoelhofgmmlcnpejgjan?hl=ru"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-2 hover:text-foreground transition-colors"
              >
                Установите расширение
              </a>{" "}
              и начните прямо сейчас.
            </motion.p>
          </motion.div>
        </div>
      </section>


      {/* Features */}
      <section id="features" className="py-24 bg-card/50 border-y border-white/5">
        <div className="max-w-7xl mx-auto px-6">
          <div className="text-center mb-16">
            <h2 className="text-3xl md:text-5xl font-bold mb-4">
              Зачем это нужно?
            </h2>
            <p className="text-muted-foreground text-lg max-w-xl mx-auto">
              Оптимизированные англоязычные промты дают значительно лучшие результаты во всех AI-сервисах. Мы убираем всё лишнее между вашей мыслью и хорошим ответом.
            </p>
          </div>

          <div className="grid md:grid-cols-2 lg:grid-cols-4 gap-6">
            {[
              {
                icon: <Brain className="w-6 h-6 text-primary" />,
                title: "Меньше галлюцинаций",
                desc: "Расширяет контекстное окно до 25% за счёт оптимизации промта, позволяет модели дольше сохранять связность рассуждений."
              },
              {
                icon: <Clock className="w-6 h-6 text-primary" />,
                title: "Экономия времени",
                desc: "Не нужно переключаться в Google Translate или DeepL, копировать текст туда-обратно. Перевод — прямо в окне чата."
              },
              {
                icon: <Zap className="w-6 h-6 text-primary" />,
                title: "Улучшение ответов",
                desc: "AI-модели обучены преимущественно на английских данных. Промт на английском = точнее понимание задачи = качественнее результат."
              },
              {
                icon: <Coins className="w-6 h-6 text-accent" />,
                title: "Экономия токенов",
                desc: "Английский текст короче русского при той же смысловой нагрузке. Экономия токенов достигает до 70% — особенно заметно на длинных промтах."
              }
            ].map((f, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="p-8 rounded-2xl bg-background border border-white/5 hover:border-primary/30 transition-colors group"
              >
                <div className="w-12 h-12 rounded-lg bg-white/5 flex items-center justify-center mb-6 group-hover:scale-110 transition-transform">
                  {f.icon}
                </div>
                <h3 className="text-xl font-bold mb-3">{f.title}</h3>
                <p className="text-muted-foreground leading-relaxed">{f.desc}</p>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Token savings comparison */}
      <section id="how-it-works" className="py-24 md:py-32 px-6 relative">
        <div className="absolute inset-0 bg-grid-pattern opacity-[0.02]" />

        <div className="max-w-4xl mx-auto relative z-10">
          <div className="text-center mb-16">
            <h2 className="text-3xl md:text-5xl font-bold mb-4">
              Меньше токенов —{" "}
              <span className="text-primary">точнее ответ</span>
            </h2>
            <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
              Один и тот же смысл по-русски занимает в 2–3 раза больше токенов. AI-модели понимают его хуже и тратят больше контекста впустую.
            </p>
          </div>

          {/* Comparison cards */}
          <div className="space-y-5">
            {[
              {
                label: "Системный промт",
                ru: { text: "Действуй как опытный инженер-программист. Проведи рефакторинг этого кода для оптимальной производительности.", tokens: 37 },
                en: { text: "Act as an expert software engineer. Refactor this code for optimal performance.", tokens: 13 },
                ratio: "2.8",
              },
              {
                label: "Инструкция JSON",
                ru: { text: "Извлеки сущности и верни результат строго в виде валидного JSON-объекта.", tokens: 35 },
                en: { text: "Extract entities and return the result strictly as a valid JSON object.", tokens: 12 },
                ratio: "2.9",
              },
            ].map((row, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="bg-card rounded-2xl border border-white/5 overflow-hidden"
              >
                {/* Header */}
                <div className="px-5 py-3 border-b border-white/5 bg-white/[0.02] flex items-center justify-between">
                  <span className="text-xs font-semibold text-muted-foreground uppercase tracking-wider">{row.label}</span>
                  <span className="text-xs font-bold text-primary bg-primary/10 border border-primary/25 px-2.5 py-0.5 rounded-full">
                    в {row.ratio}× меньше токенов
                  </span>
                </div>

                {/* Two columns */}
                <div className="grid md:grid-cols-2 divide-y md:divide-y-0 md:divide-x divide-white/5">
                  {/* Russian */}
                  <div className="p-5 flex flex-col gap-3">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-red-400/60" />
                      <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wide">Русский</span>
                    </div>
                    <p className="text-sm text-foreground/70 leading-relaxed font-mono flex-1">
                      {row.ru.text}
                    </p>
                    {/* Token bar */}
                    <div className="space-y-1.5 mt-auto">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] text-muted-foreground">Токены</span>
                        <span className="text-sm font-bold text-foreground/80">{row.ru.tokens}</span>
                      </div>
                      <div className="h-2 rounded-full bg-white/5 overflow-hidden">
                        <div className="h-full rounded-full bg-red-400/40" style={{ width: "100%" }} />
                      </div>
                    </div>
                  </div>

                  {/* English */}
                  <div className="p-5 flex flex-col gap-3 bg-primary/[0.03]">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-primary/80" />
                      <span className="text-[11px] font-medium text-primary/70 uppercase tracking-wide">English (после ZiPromt)</span>
                    </div>
                    <p className="text-sm text-foreground/90 leading-relaxed font-mono flex-1">
                      {row.en.text}
                    </p>
                    {/* Token bar */}
                    <div className="space-y-1.5 mt-auto">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] text-muted-foreground">Токены</span>
                        <span className="text-sm font-bold text-primary">{row.en.tokens}</span>
                      </div>
                      <div className="h-2 rounded-full bg-white/5 overflow-hidden">
                        <div
                          className="h-full rounded-full bg-primary/60 shadow-[0_0_8px_0_rgba(0,240,255,0.4)]"
                          style={{ width: `${(row.en.tokens / row.ru.tokens) * 100}%` }}
                        />
                      </div>
                    </div>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>

          {/* Bottom stat row */}
          <motion.div
            initial={{ opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }}
            transition={{ delay: 0.25 }}
            className="mt-8 grid grid-cols-1 sm:grid-cols-3 gap-3 text-center"
          >
            {[
              { value: "≈ 2.8×", label: "меньше токенов в промте" },
              { value: "↑ точность", label: "ответов модели" },
              { value: "↓ цена", label: "при оплате по токенам" },
            ].map((s, i) => (
              <div key={i} className="bg-card rounded-xl border border-white/5 py-3 px-4 flex items-center gap-3 sm:flex-col sm:items-center sm:py-4 sm:px-3 sm:gap-0">
                <div className="text-xl font-bold text-primary sm:mb-1 shrink-0">{s.value}</div>
                <div className="text-xs text-muted-foreground text-left sm:text-center">{s.label}</div>
              </div>
            ))}
          </motion.div>
        </div>
      </section>

      {/* Global token savings — live aggregate counter */}
      {globalStats !== null && (() => {
        const tokensRu   = Math.round(globalStats.totalCharsInput  / CHARS_PER_TOKEN_RU);
        const tokensEn   = Math.round(globalStats.totalCharsOutput / CHARS_PER_TOKEN_EN);
        const saved      = Math.max(0, tokensRu - tokensEn);
        const saves      = globalStats.totalTranslations;
        const expansion  = tokensEn > 0 ? Math.round((tokensRu / tokensEn - 1) * 100) : 0;

        return (
          <section className="py-24 md:py-32 px-6 relative overflow-hidden border-y border-white/5 bg-black/30">
            {/* Ambient glow */}
            <div className="absolute inset-0 pointer-events-none">
              <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[600px] h-[300px] rounded-full bg-primary/5 blur-3xl" />
            </div>

            <div className="max-w-4xl mx-auto relative z-10 text-center">

              {/* Live badge */}
              <motion.div
                initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }} transition={{ duration: 0.5 }}
                className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-white/5 border border-white/10 text-xs text-muted-foreground font-mono mb-10"
              >
                <span className="relative flex h-2 w-2">
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-60" />
                  <span className="relative inline-flex rounded-full h-2 w-2 bg-emerald-400" />
                </span>
                Живые данные · обновляются каждые 5 минут
              </motion.div>

              {/* Narrative headline */}
              <motion.p
                initial={{ opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }} transition={{ duration: 0.55, delay: 0.05 }}
                className="text-muted-foreground text-lg mb-4"
              >
                Это работает. Пользователи уже сэкономили
              </motion.p>

              {/* Hero number */}
              <motion.div
                initial={{ opacity: 0, scale: 0.95 }} whileInView={{ opacity: 1, scale: 1 }}
                viewport={{ once: true }} transition={{ duration: 0.6, delay: 0.1 }}
                className="mb-4"
              >
                <span className="text-6xl md:text-8xl font-extrabold tracking-tight text-transparent bg-clip-text bg-gradient-to-r from-primary via-primary/80 to-accent tabular-nums">
                  <CountUp to={saved} />
                </span>
              </motion.div>

              <motion.p
                initial={{ opacity: 0 }} whileInView={{ opacity: 1 }}
                viewport={{ once: true }} transition={{ duration: 0.5, delay: 0.2 }}
                className="text-xl md:text-2xl font-semibold text-foreground/80 mb-3"
              >
                токенов с помощью ZiPromt
              </motion.p>

              <motion.p
                initial={{ opacity: 0 }} whileInView={{ opacity: 1 }}
                viewport={{ once: true }} transition={{ duration: 0.5, delay: 0.28 }}
                className="text-muted-foreground max-w-xl mx-auto mb-16 leading-relaxed"
              >
                Каждый раз, когда расширение оптимизирует промт, оно отправляет в AI меньше токенов —
                а значит, больше места остаётся для контекста, рассуждений и развёрнутого ответа.
              </motion.p>

              {/* Supporting stats */}
              <motion.div
                initial={{ opacity: 0, y: 20 }} whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }} transition={{ duration: 0.6, delay: 0.35 }}
                className="grid grid-cols-3 gap-4 md:gap-6"
              >
                {[
                  {
                    value: saves,
                    label: "промтов улучшено",
                    sub: "во благо всего человечества",
                    color: "text-foreground",
                  },
                  {
                    value: tokensRu,
                    label: "токенов на входе",
                    sub: "столько содержали исходные русские промты",
                    color: "text-red-400",
                  },
                  {
                    value: tokensEn,
                    label: "токенов на выходе",
                    sub: "столько уходит в AI после улучшения",
                    color: "text-primary",
                  },
                ].map((s, i) => (
                  <div key={i} className="bg-white/[0.03] border border-white/5 rounded-2xl py-6 px-4 md:px-6">
                    <div className={`text-2xl md:text-3xl font-bold tabular-nums mb-1.5 ${s.color}`}>
                      <CountUp to={s.value} />
                    </div>
                    <div className="text-sm font-medium text-foreground/80 mb-1">{s.label}</div>
                    <div className="text-xs text-muted-foreground leading-snug hidden md:block">{s.sub}</div>
                  </div>
                ))}
              </motion.div>

              {/* Context expansion highlight */}
              {expansion > 0 && (
                <motion.div
                  initial={{ opacity: 0, y: 16 }} whileInView={{ opacity: 1, y: 0 }}
                  viewport={{ once: true }} transition={{ duration: 0.6, delay: 0.5 }}
                  className="mt-6 flex items-center justify-center gap-4 bg-white/[0.03] border border-white/5 rounded-2xl px-6 py-5"
                >
                  <div className="flex-shrink-0 w-10 h-10 rounded-xl bg-emerald-400/10 border border-emerald-400/20 flex items-center justify-center">
                    <span className="text-emerald-400 text-lg font-bold">↑</span>
                  </div>
                  <div className="text-left">
                    <span className="text-2xl font-extrabold text-emerald-400 tabular-nums">+{expansion}%</span>
                    <span className="text-foreground/70 font-medium ml-2">к контекстному окну в среднем</span>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      столько дополнительного пространства получает модель для рассуждений на каждый оптимизированный промт
                    </p>
                  </div>
                </motion.div>
              )}
            </div>
          </section>
        );
      })()}

      {/* AI Optimization Pro */}
      <section className="py-24 md:py-32 px-6 bg-background border-y border-white/5">
        <div className="max-w-6xl mx-auto">
          <div className="text-center mb-16">
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-xs font-mono mb-6 uppercase tracking-wider">
              <Sparkles className="w-3.5 h-3.5" />
              Pro
            </div>
            <h2 className="text-3xl md:text-5xl font-bold mb-4">
              AI-оптимизация в подписке
            </h2>
            <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
              Pro-тариф включает безлимитную нейросетевую обработку каждого промта — перед переводом система полностью переосмысливает ваш запрос.
            </p>
          </div>

          <div className="grid md:grid-cols-3 gap-6 mb-12">
            {[
              {
                badge: "Сжатие",
                badgeClass: "text-emerald-400 bg-emerald-400/10 border border-emerald-400/20",
                name: "Убирает лишнее",
                desc: "Нейросетевые алгоритмы эффективно сокращают промт, удаляя повторы, слова-паразиты и избыточные конструкции без потери смысла.",
                points: [
                  "До 40% короче при той же смысловой нагрузке",
                  "Экономит токены в платных AI-сервисах",
                  "Расширяет эффективное контекстное окно",
                ],
                glow: "",
              },
              {
                badge: "Точность",
                badgeClass: "text-primary bg-primary/10 border border-primary/20",
                name: "Исправляет и улучшает",
                desc: "Исправляет грамматические ошибки, неточные формулировки и двусмысленности — нейросеть понимает задачу правильно с первого раза.",
                points: [
                  "Грамматически правильный английский",
                  "Точные технические термины",
                  "Устраняет двусмысленность",
                ],
                glow: "shadow-[0_0_40px_-15px_rgba(0,240,255,0.15)] border-primary/30",
              },
              {
                badge: "Читаемость",
                badgeClass: "text-violet-400 bg-violet-400/10 border border-violet-400/20",
                name: "Оптимизирует структуру",
                desc: "Реструктурирует запрос так, как его лучше всего воспринимает нейросеть: чёткие инструкции, логичный порядок, нужный тон.",
                points: [
                  "Структура понятная для любой AI-модели",
                  "Правильный регистр и стиль",
                  "Лучшее качество ответов",
                ],
                glow: "",
              },
            ].map((p, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className={`p-8 rounded-2xl bg-card border border-white/5 hover:border-white/10 transition-colors flex flex-col ${p.glow}`}
              >
                <span className={`self-start text-xs font-bold uppercase tracking-wider px-2.5 py-1 rounded-full mb-5 ${p.badgeClass}`}>
                  {p.badge}
                </span>
                <h3 className="text-xl font-bold mb-3">{p.name}</h3>
                <p className="text-muted-foreground text-sm leading-relaxed mb-6">{p.desc}</p>
                <ul className="space-y-2.5 mt-auto">
                  {p.points.map((pt, j) => (
                    <li key={j} className="flex items-start gap-2.5 text-sm">
                      <Check className="w-4 h-4 text-primary mt-0.5 shrink-0" />
                      <span className="text-muted-foreground">{pt}</span>
                    </li>
                  ))}
                </ul>
              </motion.div>
            ))}
          </div>

          <div className="text-center">
            <p className="text-sm text-muted-foreground mb-6">
              На Free-тарифе — 10 оптимизаций в сутки.
            </p>
            <a
              href="/register"
              className="inline-flex items-center gap-2 h-11 px-7 rounded-lg bg-primary text-primary-foreground font-semibold text-sm hover:brightness-110 transition-all"
            >
            Бесплатная неделя Pro-тарифа по промокоду FREEWEEK
              <ArrowRight className="w-4 h-4" />
            </a>
          </div>
        </div>
      </section>

      {/* Mid-page CTA */}
      <section className="relative h-[360px] border-b border-white/5 overflow-hidden flex items-center justify-center">
        <picture>
          <source srcSet="/models-bg.webp" type="image/webp" />
          <img src="/models-bg.png" alt="" className="absolute inset-0 w-full h-full object-cover opacity-20" loading="lazy" />
        </picture>
        <div className="absolute inset-0 bg-gradient-to-t from-background via-transparent to-background" />
        <div className="relative z-10 text-center max-w-2xl px-6">
          <h2 className="text-3xl md:text-4xl font-bold mb-4 tracking-tight">
            Больше никаких лишних вкладок
          </h2>
          <p className="text-muted-foreground mb-8">
            Установите расширение один раз — и забудьте о переводчиках и бесконечном переключении между вкладками браузера. 
          </p>
          <a
            href="https://chromewebstore.google.com/detail/zipromt/dbemnjgnkmgnmoelhofgmmlcnpejgjan?hl=ru"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="button-mid-cta"
            className="group inline-flex items-center gap-4 px-6 py-3.5 rounded-2xl bg-white/5 border border-white/10 hover:border-primary/50 hover:bg-primary/5 transition-all duration-300 shadow-[0_0_0_0_rgba(99,102,241,0)] hover:shadow-[0_0_30px_-8px_rgba(99,102,241,0.5)] mx-auto"
          >
            <img src="/icon128.png" alt="ZiPromt" className="w-10 h-10 rounded-xl shrink-0" />
            <div className="text-left">
              <div className="text-[11px] text-muted-foreground leading-none mb-1">Доступно в</div>
              <div className="text-sm font-bold text-foreground leading-none">Chrome Web Store</div>
            </div>
            <ChevronRight className="w-4 h-4 text-muted-foreground group-hover:text-primary group-hover:translate-x-0.5 transition-all duration-300 ml-1" />
          </a>
        </div>
      </section>

      {/* Testimonials */}
      <section className="py-24 bg-background border-y border-white/5">
        <div className="max-w-7xl mx-auto px-6">
          <div className="text-center mb-16">
            <h2 className="text-3xl md:text-5xl font-bold mb-4">
              Что говорят <span className="text-primary">пользователи</span>
            </h2>
          </div>
          <div className="grid md:grid-cols-3 gap-6">
            {[
              {
                text: "Я использую ChatGPT каждый день для работы. Постоянно копировать в переводчик — реально раздражало. Теперь нажимаю одну кнопку прямо в чате.",
                author: "Андрей К.",
                role: "Маркетолог"
              },
              {
                text: "Заметил разницу в качестве ответов сразу. Claude на английском промте выдаёт структурированный результат, на русском — обтекаемые формулировки.",
                author: "Дмитрий Р.",
                role: "Разработчик"
              },
              {
                text: "Пользуюсь Perplexity для исследований. Перевод экономит кучу времени, особенно когда пишешь длинные сложные запросы.",
                author: "Екатерина М.",
                role: "Аналитик"
              }
            ].map((t, i) => (
              <motion.div
                key={i}
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="p-8 rounded-2xl bg-card border border-white/5 flex flex-col"
              >
                <div className="flex text-primary mb-4 gap-1">
                  {[...Array(5)].map((_, j) => (
                    <svg key={j} className="w-4 h-4 fill-primary" viewBox="0 0 20 20">
                      <path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 00.95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 00-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 00-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 00-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 00.951-.69l1.07-3.292z" />
                    </svg>
                  ))}
                </div>
                <p className="text-muted-foreground leading-relaxed flex-1">«{t.text}»</p>
                <div className="flex items-center gap-3 mt-6">
                  <div className="w-10 h-10 rounded-full bg-primary/20 flex items-center justify-center font-bold text-primary shrink-0">
                    {t.author[0]}
                  </div>
                  <div>
                    <div className="font-bold text-sm">{t.author}</div>
                    <div className="text-xs text-muted-foreground">{t.role}</div>
                  </div>
                </div>
              </motion.div>
            ))}
          </div>
        </div>
      </section>

      {/* Supported Platforms */}
      <section className="border-y border-white/5 bg-black/20 py-8 relative z-10">
        <div className="max-w-7xl mx-auto px-6">
          <p className="text-center text-xs font-mono text-muted-foreground uppercase tracking-widest mb-6">
            Работает в этих сервисах
          </p>
          <div className="flex flex-wrap justify-center gap-x-8 gap-y-4">
            {PLATFORMS.map((p) => (
              <div
                key={p.name}
                className="flex items-center gap-2 font-semibold text-base text-foreground/50 hover:text-foreground transition-colors duration-300"
              >
                <img
                  src={`https://www.google.com/s2/favicons?sz=32&domain=${p.domain}`}
                  alt={p.name}
                  width={18}
                  height={18}
                  className="rounded-sm opacity-70 group-hover:opacity-100"
                  onError={(e) => {
                    (e.currentTarget as HTMLImageElement).style.display = "none";
                  }}
                />
                {p.name}
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="py-24 md:py-32 px-6">
        <div className="max-w-3xl mx-auto">
          <div className="text-center mb-12">
            <h2 className="text-3xl md:text-5xl font-bold mb-4">Простая цена</h2>
            <p className="text-muted-foreground">10 переводов в день бесплатно. Pro — AI-оптимизация без ограничений.</p>
          </div>

          <div className="grid md:grid-cols-2 gap-6">
            {/* Monthly */}
            <motion.div
              initial={{ opacity: 0, y: 30 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              className="p-8 rounded-2xl bg-card border border-white/10 flex flex-col"
            >
              <div className="text-sm font-semibold text-muted-foreground mb-6">На месяц</div>

              {isPromo && (
                <div className="flex items-center gap-2 mb-2">
                  <span className="text-base text-muted-foreground line-through">{basePrice} ₽</span>
                  <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400 text-[11px] font-bold uppercase tracking-wide">
                    Promo
                  </span>
                </div>
              )}

              <div className="flex items-end gap-2 mb-2">
                <span className="text-5xl font-bold">{price}</span>
                <span className="text-xl font-bold text-muted-foreground mb-1">₽</span>
                <span className="text-muted-foreground mb-1">/мес</span>
              </div>              
              <ul className="space-y-3 mb-8 flex-1">
                {[
                  "AI-оптимизация каждого промта",
                  "Переводы без ограничений",
                  "Работает в 16 AI-сервисах",                  
                ].map((item, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-sm">
                    <Check className="w-4 h-4 text-primary mt-0.5 shrink-0" />
                    <span className="text-foreground">{item}</span>
                  </li>
                ))}
              </ul>
              <a
                href="/register"
                data-testid="button-pricing-monthly"
                className="block w-full h-12 rounded-lg bg-white/10 border border-white/15 text-foreground font-semibold text-sm hover:bg-white/15 transition-all flex items-center justify-center"
              >
                Попробовать бесплатно
              </a>
            </motion.div>

            {/* Annual */}
            <motion.div
              initial={{ opacity: 0, y: 30 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true }}
              transition={{ delay: 0.1 }}
              className="p-8 rounded-2xl bg-[#0A0A0F] border border-primary/50 relative shadow-[0_0_60px_-20px_rgba(0,240,255,0.2)] flex flex-col"
            >
              <div className="absolute top-0 right-6 -translate-y-1/2 px-3 py-1 bg-primary text-primary-foreground text-xs font-bold rounded-full uppercase tracking-wider">
                4 месяца бесплатно
              </div>
              <div className="text-sm font-semibold text-muted-foreground mb-6">На год</div>
              <div className="flex items-end gap-2 mb-1">
                <span className="text-5xl font-bold">{Number(priceAnnual).toLocaleString("ru-RU")}</span>
                <span className="text-xl font-bold text-muted-foreground mb-1">₽</span>
              </div>
              <p className="text-xs text-primary font-medium mb-1">{pricePerMonth} ₽/мес — 4 месяца в подарок</p>              
              <ul className="space-y-3 mb-8 flex-1">
                {[
                  "AI-оптимизация каждого промта",
                  "Переводы без ограничений",
                  "Работает в 16 AI-сервисах",                  
                ].map((item, i) => (
                  <li key={i} className="flex items-start gap-2.5 text-sm">
                    <Check className="w-4 h-4 text-primary mt-0.5 shrink-0" />
                    <span className="text-foreground">{item}</span>
                  </li>
                ))}
              </ul>
              <a
                href="/register"
                data-testid="button-pricing-cta"
                className="block w-full h-12 rounded-lg bg-primary text-primary-foreground font-bold text-sm hover:brightness-110 transition-all shadow-[0_0_20px_-5px_rgba(0,240,255,0.4)] flex items-center justify-center"
              >
                Попробовать бесплатно
              </a>          
            </motion.div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-white/5 py-12 px-6 bg-card/50">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded-lg bg-primary/10 border border-primary/30 flex items-center justify-center">
              <Zap className="w-3 h-3 text-primary" />
            </div>
            <span className="font-bold tracking-tight text-muted-foreground">ZiPromt</span>
          </div>
          <div className="flex flex-wrap justify-center md:justify-end gap-x-6 gap-y-2 text-sm text-muted-foreground">
            <a href="https://chromewebstore.google.com/detail/zipromt/dbemnjgnkmgnmoelhofgmmlcnpejgjan?hl=ru" target="_blank" rel="noopener noreferrer" className="hover:text-foreground transition-colors" data-testid="link-cws">Chrome Web Store</a>
            <a href="https://t.me/zipromt" target="_blank" rel="noopener noreferrer" className="hover:text-foreground transition-colors" data-testid="link-telegram">Telegram</a>
            <Link href="/offer" className="hover:text-foreground transition-colors" data-testid="link-offer">Оферта</Link>
            <Link href="/terms" className="hover:text-foreground transition-colors" data-testid="link-terms">Соглашение</Link>
            <Link href="/refund" className="hover:text-foreground transition-colors" data-testid="link-refund">Возврат</Link>
            <Link href="/privacy" className="hover:text-foreground transition-colors" data-testid="link-privacy">Конфиденциальность</Link>
            <Link href="/requisites" className="hover:text-foreground transition-colors" data-testid="link-requisites">Реквизиты</Link>
          </div>
        </div>
      </footer>

    </div>
  );
}
