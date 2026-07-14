import { useState, useEffect } from "react";
import { useAuth } from "@/hooks/useAuth";
import { motion, type Variants } from "framer-motion";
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
  ArrowLeftRight,
  Brain,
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

const PLATFORMS = [
  { name: "ChatGPT",    domain: "chatgpt.com" },
  { name: "Claude",     domain: "claude.ai" },
  { name: "Gemini",     domain: "gemini.google.com" },
  { name: "Perplexity", domain: "perplexity.ai" },
  { name: "Mistral",    domain: "chat.mistral.ai" },
  { name: "Grok",       domain: "x.ai" },
  { name: "DeepSeek",   domain: "chat.deepseek.com" },
  { name: "Copilot",    domain: "copilot.microsoft.com" },
  { name: "Poe",        domain: "poe.com" },
  { name: "You.com",    domain: "you.com" },
  { name: "Replit AI",  domain: "replit.com" },
];

export default function Landing() {
  const { isAuthenticated } = useAuth();
  const [price, setPrice] = useState("299");
  const [priceAnnual, setPriceAnnual] = useState("2990");
  const [pricePerMonth, setPricePerMonth] = useState("249");

  useEffect(() => {
    fetch("/api/settings/public")
      .then((r) => r.json())
      .then((d) => {
        if (d.subscriptionPriceRub) setPrice(d.subscriptionPriceRub);
        if (d.subscriptionPriceAnnualRub) setPriceAnnual(d.subscriptionPriceAnnualRub);
        if (d.subscriptionPricePerMonthAnnualRub) setPricePerMonth(d.subscriptionPricePerMonthAnnualRub);
      })
      .catch(() => {});
  }, []);

  return (
    <div className="min-h-screen bg-background text-foreground overflow-x-hidden selection:bg-primary/30 selection:text-primary">

      {/* Navigation */}
      <nav className="fixed top-0 left-0 right-0 z-50 border-b border-white/5 bg-background/80 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-4 md:px-6 h-14 md:h-16 flex items-center justify-between gap-2">
          {/* Logo */}
          <div className="flex items-center gap-2 shrink-0">
            <div className="w-8 h-8 rounded bg-primary/20 flex items-center justify-center border border-primary/30">
              <ArrowLeftRight className="w-4 h-4 text-primary" />
            </div>
            <span className="font-bold tracking-tight text-lg">ZiPromt</span>
          </div>

          {/* Desktop nav links — only at lg+ */}
          <div className="hidden lg:flex items-center gap-8 text-sm font-medium text-muted-foreground">
            <a href="#how-it-works" className="hover:text-foreground transition-colors whitespace-nowrap">Как работает</a>
            <a href="#features" className="hover:text-foreground transition-colors whitespace-nowrap">Возможности</a>
            <a href="#pricing" className="hover:text-foreground transition-colors whitespace-nowrap">Цены</a>
            <a href="https://telegram.me/zipromt?direct" target="_blank" rel="noopener noreferrer" className="hover:text-foreground transition-colors whitespace-nowrap">Поддержка</a>
          </div>

          {/* CTA buttons */}
          <div className="flex items-center gap-2 lg:gap-3 shrink-0">
            <a
              href={isAuthenticated ? "/dashboard" : "/login"}
              className="h-9 px-3 lg:px-4 rounded text-sm font-semibold text-muted-foreground hover:text-foreground transition-colors flex items-center whitespace-nowrap"
            >
              {isAuthenticated ? "Личный кабинет" : "Войти"}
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
          <img src="/hero-bg.png" alt="" className="w-full h-full object-cover mix-blend-screen" />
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
              Мгновенный перевод промтов
            </motion.div>

            <motion.h1
              variants={FADE_UP}
              className="text-5xl md:text-7xl lg:text-8xl font-bold tracking-tighter leading-[1.1] mb-6"
            >
              <span className="text-gradient">Выжми<br />из AI-подписки</span>
              <br />
              до 45% больше
            </motion.h1>

            <motion.p
              variants={FADE_UP}
              className="text-lg md:text-xl text-muted-foreground max-w-2xl mb-10 leading-relaxed"
            >
              ZiPromt увеличивает лимит запросов до 45%, расширяет контекстное окно до 25% и помогает получить более качественные ответы, мгновенно переводя ваш запрос на английский язык — его нейросети понимают намного лучше. 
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
              Карта не нужна. Просто установите расширение.
            </motion.p>
          </motion.div>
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

      {/* Demo / How it works */}
      <section id="how-it-works" className="py-24 md:py-32 px-6 relative">
        <div className="absolute inset-0 bg-grid-pattern opacity-[0.02]" />

        <div className="max-w-6xl mx-auto relative z-10">
          <div className="text-center mb-16">
            <h2 className="text-3xl md:text-5xl font-bold mb-4">
              Один клик — <span className="text-primary">готовый промт</span>
            </h2>
            <p className="text-muted-foreground text-lg max-w-2xl mx-auto">
              Вы пишете промт на русском прямо в чате, нажимаете комбинацию кнопок — получаете готовый перевод на английский и тут же отправляете.
            </p>
          </div>

          <div className="grid md:grid-cols-12 gap-8 items-center">

            {/* Left: Russian input */}
            <motion.div
              initial={{ opacity: 0, x: -30 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }}
              className="md:col-span-5 bg-card rounded-xl border border-white/5 overflow-hidden shadow-2xl"
            >
              <div className="px-4 py-3 border-b border-white/5 bg-white/[0.02] flex items-center gap-2">
                <Copy className="w-4 h-4 text-muted-foreground" />
                <span className="text-xs font-mono text-muted-foreground">Ваш промт на русском</span>
              </div>
              <div className="p-6">
                <p className="font-mono text-sm text-foreground/80 leading-relaxed">
                  «Пожалуйста, объясни мне простыми словами, что такое квантовые вычисления, чем они принципиально отличаются от обычных компьютеров и для каких практических задач они могут реально пригодиться в ближайшие несколько лет.»
                </p>
              </div>
            </motion.div>

            {/* Center: Arrow */}
            <div className="md:col-span-2 flex justify-center">
              <motion.div
                initial={{ scale: 0.8, opacity: 0 }} whileInView={{ scale: 1, opacity: 1 }} viewport={{ once: true }}
                className="w-16 h-16 rounded-full bg-primary/10 border border-primary/30 flex items-center justify-center relative shadow-[0_0_30px_-5px_rgba(0,240,255,0.3)]"
              >
                <div className="absolute inset-0 rounded-full border border-primary animate-ping opacity-20" />
                <ArrowLeftRight className="w-6 h-6 text-primary" />
              </motion.div>
            </div>

            {/* Right: English output */}
            <motion.div
              initial={{ opacity: 0, x: 30 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }}
              className="md:col-span-5 bg-[#0A0A0F] rounded-xl border border-primary/30 overflow-hidden shadow-[0_0_40px_-15px_rgba(0,240,255,0.2)]"
            >
              <div className="px-4 py-3 border-b border-white/5 bg-primary/5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-primary" />
                  <span className="text-xs font-mono text-primary">Переведено — готово к отправке</span>
                </div>
                <div className="flex gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-red-500/50" />
                  <span className="w-2 h-2 rounded-full bg-yellow-500/50" />
                  <span className="w-2 h-2 rounded-full bg-green-500/50" />
                </div>
              </div>
              <div className="p-6">
                <p className="font-mono text-sm text-accent leading-relaxed opacity-90">
                  "Explain quantum computing in simple terms: how it differs from classical computers and what practical use cases it will have in the next few years."
                </p>
              </div>
            </motion.div>
          </div>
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
              Английские промты дают значительно лучшие результаты во всех AI-сервисах. Мы убираем всё лишнее между вашей мыслью и хорошим ответом.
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
              Pro-тариф включает нейросетевую обработку каждого промта — перед переводом система полностью переосмысливает ваш запрос.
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
              На Free-тарифе — быстрая локальная очистка без AI. Pro включает полную нейросетевую оптимизацию.
            </p>
            <a
              href="/register"
              className="inline-flex items-center gap-2 h-11 px-7 rounded-lg bg-primary text-primary-foreground font-semibold text-sm hover:brightness-110 transition-all"
            >
              Попробовать Pro бесплатно 7 дней
              <ArrowRight className="w-4 h-4" />
            </a>
          </div>
        </div>
      </section>

      {/* Mid-page CTA */}
      <section className="relative h-[360px] border-b border-white/5 overflow-hidden flex items-center justify-center">
        <img src="/models-bg.png" alt="" className="absolute inset-0 w-full h-full object-cover opacity-20" />
        <div className="absolute inset-0 bg-gradient-to-t from-background via-transparent to-background" />
        <div className="relative z-10 text-center max-w-2xl px-6">
          <h2 className="text-3xl md:text-4xl font-bold mb-4 tracking-tight">
            Больше никаких лишних вкладок
          </h2>
          <p className="text-muted-foreground mb-8">
            Установите расширение один раз — и забудьте о переводчиках и бесконечном переключении между вкладками браузера. 
          </p>
          <button
            data-testid="button-mid-cta"
            className="h-12 px-8 rounded-lg bg-white text-black font-bold text-sm hover:bg-gray-200 transition-all flex items-center gap-2 mx-auto"
          >
            Установить расширение
            <ChevronRight className="w-4 h-4" />
          </button>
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

      {/* Pricing */}
      <section id="pricing" className="py-24 md:py-32 px-6">
        <div className="max-w-3xl mx-auto">
          <div className="text-center mb-12">
            <h2 className="text-3xl md:text-5xl font-bold mb-4">Простая цена</h2>
            <p className="text-muted-foreground">10 переводов в день бесплатно. Pro — без ограничений + AI-оптимизация.</p>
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
              <div className="flex items-end gap-2 mb-2">
                <span className="text-5xl font-bold">{price}</span>
                <span className="text-xl font-bold text-muted-foreground mb-1">₽</span>
                <span className="text-muted-foreground mb-1">/мес</span>
              </div>
              <p className="text-xs text-muted-foreground mb-8">После триала. Отмена в любой момент.</p>
              <ul className="space-y-3 mb-8 flex-1">
                {[
                  "AI-оптимизация каждого промта",
                  "Переводы без ограничений",
                  "11 AI-сервисов",
                  "7 дней пробного периода",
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
                2 месяца бесплатно
              </div>
              <div className="text-sm font-semibold text-muted-foreground mb-6">На год</div>
              <div className="flex items-end gap-2 mb-1">
                <span className="text-5xl font-bold">{Number(priceAnnual).toLocaleString("ru-RU")}</span>
                <span className="text-xl font-bold text-muted-foreground mb-1">₽</span>
              </div>
              <p className="text-xs text-primary font-medium mb-1">{pricePerMonth} ₽/мес — дешевле на 2 месяца</p>
              <p className="text-xs text-muted-foreground mb-8">После триала. Отмена в любой момент.</p>
              <ul className="space-y-3 mb-8 flex-1">
                {[
                  "AI-оптимизация каждого промта",
                  "Переводы без ограничений",
                  "11 AI-сервисов",
                  "7 дней пробного периода",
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
              <p className="text-center text-xs text-muted-foreground mt-3">
                Карта не нужна для пробного периода
              </p>
            </motion.div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-white/5 py-12 px-6 bg-card/50">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded bg-primary/20 flex items-center justify-center border border-primary/30">
              <ArrowLeftRight className="w-3 h-3 text-primary" />
            </div>
            <span className="font-bold tracking-tight text-muted-foreground">ZiPromt</span>
          </div>
          <div className="flex flex-wrap justify-center md:justify-end gap-x-6 gap-y-2 text-sm text-muted-foreground">
            <a href="https://telegram.me/zipromt" target="_blank" rel="noopener noreferrer" className="hover:text-foreground transition-colors" data-testid="link-telegram">Telegram</a>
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
