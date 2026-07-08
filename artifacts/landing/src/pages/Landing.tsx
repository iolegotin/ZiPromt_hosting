import { useState } from "react";
import { motion } from "framer-motion";
import { 
  ArrowRight, 
  Sparkles, 
  Code, 
  Cpu, 
  Layers, 
  Zap, 
  Check, 
  ChevronRight,
  Terminal,
  MessageSquareCode
} from "lucide-react";
import { SiGoogle, SiMeta } from "react-icons/si";

const FADE_UP = {
  hidden: { opacity: 0, y: 30 },
  visible: { opacity: 1, y: 0, transition: { duration: 0.6, ease: "easeOut" } }
};

const STAGGER = {
  hidden: { opacity: 0 },
  visible: {
    opacity: 1,
    transition: {
      staggerChildren: 0.15
    }
  }
};

export default function Landing() {
  const [activeTab, setActiveTab] = useState<"text" | "image" | "code">("text");

  return (
    <div className="min-h-screen bg-background text-foreground overflow-x-hidden selection:bg-primary/30 selection:text-primary">
      
      {/* Navigation */}
      <nav className="fixed top-0 left-0 right-0 z-50 border-b border-white/5 bg-background/80 backdrop-blur-md">
        <div className="max-w-7xl mx-auto px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded bg-primary/20 flex items-center justify-center border border-primary/30">
              <Sparkles className="w-4 h-4 text-primary" />
            </div>
            <span className="font-bold tracking-tight text-lg">PromptCore</span>
          </div>
          <div className="hidden md:flex items-center gap-8 text-sm font-medium text-muted-foreground">
            <a href="#features" className="hover:text-foreground transition-colors">Features</a>
            <a href="#how-it-works" className="hover:text-foreground transition-colors">How it Works</a>
            <a href="#pricing" className="hover:text-foreground transition-colors">Pricing</a>
          </div>
          <div>
            <button className="h-9 px-4 rounded bg-primary text-primary-foreground font-semibold text-sm hover:brightness-110 transition-all flex items-center gap-2">
              Try for Free
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </nav>

      {/* Hero Section */}
      <section className="relative pt-32 pb-20 md:pt-48 md:pb-32 px-6">
        <div className="absolute inset-0 z-0 opacity-20 pointer-events-none">
          <img src="/hero-bg.png" alt="" className="w-full h-full object-cover object-center mix-blend-screen" />
          <div className="absolute inset-0 bg-gradient-to-b from-background/0 via-background/80 to-background" />
        </div>
        
        <div className="max-w-4xl mx-auto relative z-10 text-center">
          <motion.div 
            initial="hidden" animate="visible" variants={STAGGER}
            className="flex flex-col items-center"
          >
            <motion.div variants={FADE_UP} className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-xs font-mono mb-8 uppercase tracking-wider">
              <span className="w-2 h-2 rounded-full bg-primary animate-pulse" />
              Engineered for the AI-Native Era
            </motion.div>
            
            <motion.h1 variants={FADE_UP} className="text-5xl md:text-7xl lg:text-8xl font-bold tracking-tighter leading-[1.1] mb-6">
              Stop guessing. <br />
              Start <span className="text-gradient">commanding.</span>
            </motion.h1>
            
            <motion.p variants={FADE_UP} className="text-lg md:text-xl text-muted-foreground max-w-2xl mb-10 leading-relaxed">
              Instantly translate vague thoughts into precision-engineered prompts for ChatGPT, Claude, and Midjourney. A professional prompt engineer, available 24/7.
            </motion.p>
            
            <motion.div variants={FADE_UP} className="flex flex-col sm:flex-row items-center gap-4 w-full justify-center">
              <button className="h-14 px-8 rounded-lg bg-primary text-primary-foreground font-bold text-base hover:brightness-110 transition-all flex items-center gap-2 shadow-[0_0_40px_-10px_rgba(0,240,255,0.4)]">
                Start Optimizing Now
                <Zap className="w-5 h-5 fill-current" />
              </button>
              <button className="h-14 px-8 rounded-lg bg-secondary text-secondary-foreground font-bold text-base hover:bg-secondary/80 transition-all border border-white/5">
                View Documentation
              </button>
            </motion.div>
          </motion.div>
        </div>
      </section>

      {/* Model Logos */}
      <section className="border-y border-white/5 bg-black/20 py-8 relative z-10">
        <div className="max-w-7xl mx-auto px-6">
          <p className="text-center text-xs font-mono text-muted-foreground uppercase tracking-widest mb-6">Seamlessly targets top models</p>
          <div className="flex flex-wrap justify-center gap-8 md:gap-16 opacity-50 grayscale hover:grayscale-0 transition-all duration-500">
            <div className="flex items-center gap-2 font-bold text-xl"><Cpu className="w-6 h-6" /> GPT-4o</div>
            <div className="flex items-center gap-2 font-bold text-xl"><MessageSquareCode className="w-6 h-6" /> Claude 3.5</div>
            <div className="flex items-center gap-2 font-bold text-xl"><SiGoogle className="w-6 h-6" /> Gemini Pro</div>
            <div className="flex items-center gap-2 font-bold text-xl"><SiMeta className="w-6 h-6" /> Llama 3</div>
            <div className="flex items-center gap-2 font-bold text-xl"><Layers className="w-6 h-6" /> Midjourney</div>
          </div>
        </div>
      </section>

      {/* Demo Section */}
      <section id="how-it-works" className="py-24 md:py-32 px-6 relative">
        <div className="absolute inset-0 bg-grid-pattern opacity-[0.02]" />
        
        <div className="max-w-6xl mx-auto relative z-10">
          <div className="text-center mb-16">
            <h2 className="text-3xl md:text-5xl font-bold mb-4">From raw intent to <span className="text-primary">pure precision</span>.</h2>
            <p className="text-muted-foreground text-lg max-w-2xl mx-auto">See how PromptCore rewrites your inputs based on the exact specifications of the target model's architecture.</p>
          </div>

          <div className="grid md:grid-cols-12 gap-8 items-center">
            
            {/* Left: Input */}
            <motion.div 
              initial={{ opacity: 0, x: -30 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }}
              className="md:col-span-5 bg-card rounded-xl border border-white/5 overflow-hidden shadow-2xl"
            >
              <div className="px-4 py-3 border-b border-white/5 bg-white/[0.02] flex items-center gap-2">
                <Terminal className="w-4 h-4 text-muted-foreground" />
                <span className="text-xs font-mono text-muted-foreground">Raw Input</span>
              </div>
              <div className="p-6">
                <p className="font-mono text-sm text-foreground/80 leading-relaxed">
                  "Write a blog post about artificial intelligence for my marketing agency. Make it sound professional but easy to read."
                </p>
              </div>
            </motion.div>

            {/* Center: Translator */}
            <div className="md:col-span-2 flex justify-center">
              <motion.div 
                initial={{ scale: 0.8, opacity: 0 }} whileInView={{ scale: 1, opacity: 1 }} viewport={{ once: true }}
                className="w-16 h-16 rounded-full bg-primary/10 border border-primary/30 flex items-center justify-center relative shadow-[0_0_30px_-5px_rgba(0,240,255,0.3)]"
              >
                <div className="absolute inset-0 rounded-full border border-primary animate-ping opacity-20" />
                <Sparkles className="w-6 h-6 text-primary" />
              </motion.div>
            </div>

            {/* Right: Output */}
            <motion.div 
              initial={{ opacity: 0, x: 30 }} whileInView={{ opacity: 1, x: 0 }} viewport={{ once: true }}
              className="md:col-span-5 bg-[#0A0A0F] rounded-xl border border-primary/30 overflow-hidden shadow-[0_0_40px_-15px_rgba(0,240,255,0.2)]"
            >
              <div className="px-4 py-3 border-b border-white/5 bg-primary/5 flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <Code className="w-4 h-4 text-primary" />
                  <span className="text-xs font-mono text-primary">Optimized for GPT-4o</span>
                </div>
                <div className="flex gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-red-500/50" />
                  <span className="w-2 h-2 rounded-full bg-yellow-500/50" />
                  <span className="w-2 h-2 rounded-full bg-green-500/50" />
                </div>
              </div>
              <div className="p-6">
                <p className="font-mono text-sm text-accent leading-relaxed opacity-90">
                  Act as an expert B2B Content Marketer with a background in communicating complex technical concepts to non-technical business leaders.
                  <br /><br />
                  Task: Draft a 1,200-word authoritative blog post on "The Impact of Generative AI on Marketing Strategy."
                  <br /><br />
                  Tone: Authoritative, pragmatic, accessible (Flesch-Kincaid grade level 8).
                  <br /><br />
                  Formatting constraints:<br />
                  - Use markdown headers (H2, H3)<br />
                  - Include 3 specific industry use-cases<br />
                  - End with an actionable conclusion
                </p>
              </div>
            </motion.div>
          </div>
        </div>
      </section>

      {/* Features Grid */}
      <section id="features" className="py-24 bg-card/50 border-y border-white/5">
        <div className="max-w-7xl mx-auto px-6">
          <div className="text-center mb-16">
            <h2 className="text-3xl md:text-5xl font-bold mb-4">Built for <span className="text-gradient">every workflow.</span></h2>
          </div>

          <div className="grid md:grid-cols-3 gap-6">
            {[
              {
                icon: <MessageSquareCode className="w-6 h-6 text-primary" />,
                title: "Context Injection",
                desc: "Automatically weaves your brand guidelines, tone preferences, and background info into every prompt."
              },
              {
                icon: <Cpu className="w-6 h-6 text-accent" />,
                title: "Model Specificity",
                desc: "A prompt for Claude isn't a prompt for ChatGPT. We optimize syntax for the exact target architecture."
              },
              {
                icon: <Layers className="w-6 h-6 text-primary" />,
                title: "Chain of Thought",
                desc: "Forces models to show their reasoning before outputting, drastically reducing hallucinations."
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

      {/* Decorative Image Section */}
      <section className="relative h-[400px] border-b border-white/5 overflow-hidden flex items-center justify-center">
        <img src="/models-bg.png" alt="AI Network" className="absolute inset-0 w-full h-full object-cover opacity-30" />
        <div className="absolute inset-0 bg-gradient-to-t from-background via-transparent to-background" />
        <div className="relative z-10 text-center max-w-2xl px-6">
          <h2 className="text-4xl font-bold mb-6 tracking-tight">Stop wasting tokens on bad inputs.</h2>
          <button className="h-12 px-6 rounded bg-white text-black font-bold text-sm hover:bg-gray-200 transition-all flex items-center gap-2 mx-auto">
            Try the Sandbox
            <ChevronRight className="w-4 h-4" />
          </button>
        </div>
      </section>

      {/* Testimonials */}
      <section className="py-24 bg-background border-y border-white/5">
        <div className="max-w-7xl mx-auto px-6">
          <div className="text-center mb-16">
            <h2 className="text-3xl md:text-5xl font-bold mb-4">Trusted by <span className="text-primary">power users.</span></h2>
          </div>
          <div className="grid md:grid-cols-3 gap-6">
            {[
              { text: "It's like having a prompt engineer reviewing my work before I hit enter. My Midjourney outputs improved overnight.", author: "Sarah J.", role: "Art Director" },
              { text: "I used to spend 15 minutes iterating on coding prompts to get Claude to output exactly what I wanted. Now it takes 10 seconds.", author: "Mark T.", role: "Senior Developer" },
              { text: "PromptCore translates my vague marketing ideas into structured, high-converting copy prompts. It's magic.", author: "Elena R.", role: "Growth Marketer" }
            ].map((t, i) => (
              <motion.div 
                key={i} 
                initial={{ opacity: 0, y: 20 }}
                whileInView={{ opacity: 1, y: 0 }}
                viewport={{ once: true }}
                transition={{ delay: i * 0.1 }}
                className="p-8 rounded-2xl bg-card border border-white/5"
              >
                <div className="flex text-primary mb-4">
                  {[...Array(5)].map((_, j) => <Sparkles key={j} className="w-4 h-4" />)}
                </div>
                <p className="text-muted-foreground mb-6 leading-relaxed">"{t.text}"</p>
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-primary/20 flex items-center justify-center font-bold text-primary">{t.author[0]}</div>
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
        <div className="max-w-7xl mx-auto">
          <div className="text-center mb-16">
            <h2 className="text-3xl md:text-5xl font-bold mb-4">Simple, transparent pricing.</h2>
            <p className="text-muted-foreground">Start free. Upgrade when you need more power.</p>
          </div>

          <div className="grid md:grid-cols-2 gap-8 max-w-4xl mx-auto">
            {/* Free */}
            <div className="p-8 rounded-2xl bg-card border border-white/5 relative">
              <h3 className="text-2xl font-bold mb-2">Hobbyist</h3>
              <div className="mb-6">
                <span className="text-4xl font-bold">$0</span>
                <span className="text-muted-foreground">/mo</span>
              </div>
              <p className="text-sm text-muted-foreground mb-8">Perfect for casual AI users wanting better results.</p>
              
              <ul className="space-y-4 mb-8">
                {['50 translations per month', 'Basic text models (GPT-3.5, Claude Haiku)', 'Standard templates'].map((item, i) => (
                  <li key={i} className="flex items-center gap-3 text-sm">
                    <Check className="w-4 h-4 text-primary" />
                    <span>{item}</span>
                  </li>
                ))}
              </ul>
              
              <button className="w-full h-12 rounded-lg bg-secondary text-secondary-foreground font-semibold hover:bg-secondary/80 transition-colors">
                Start Free
              </button>
            </div>

            {/* Pro */}
            <div className="p-8 rounded-2xl bg-[#0A0A0F] border border-primary/50 relative shadow-[0_0_40px_-15px_rgba(0,240,255,0.15)]">
              <div className="absolute top-0 right-8 -translate-y-1/2 px-3 py-1 bg-primary text-primary-foreground text-xs font-bold rounded-full uppercase tracking-wider">
                Most Popular
              </div>
              <h3 className="text-2xl font-bold mb-2 text-primary">Professional</h3>
              <div className="mb-6">
                <span className="text-4xl font-bold">$19</span>
                <span className="text-muted-foreground">/mo</span>
              </div>
              <p className="text-sm text-muted-foreground mb-8">For creators and developers who live in AI.</p>
              
              <ul className="space-y-4 mb-8">
                {['Unlimited translations', 'Advanced models (GPT-4o, Claude 3.5 Sonnet, Midjourney)', 'Custom brand context injection', 'API access'].map((item, i) => (
                  <li key={i} className="flex items-center gap-3 text-sm">
                    <Check className="w-4 h-4 text-primary" />
                    <span className="text-foreground">{item}</span>
                  </li>
                ))}
              </ul>
              
              <button className="w-full h-12 rounded-lg bg-primary text-primary-foreground font-bold hover:brightness-110 transition-all shadow-[0_0_20px_-5px_rgba(0,240,255,0.4)]">
                Upgrade to Pro
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Footer */}
      <footer className="border-t border-white/5 py-12 px-6 bg-card/50">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row items-center justify-between gap-6">
          <div className="flex items-center gap-2">
            <div className="w-6 h-6 rounded bg-primary/20 flex items-center justify-center border border-primary/30">
              <Sparkles className="w-3 h-3 text-primary" />
            </div>
            <span className="font-bold tracking-tight text-muted-foreground">PromptCore</span>
          </div>
          <div className="flex gap-6 text-sm text-muted-foreground">
            <a href="#" className="hover:text-foreground">Twitter</a>
            <a href="#" className="hover:text-foreground">GitHub</a>
            <a href="#" className="hover:text-foreground">Terms</a>
            <a href="#" className="hover:text-foreground">Privacy</a>
          </div>
        </div>
      </footer>
    </div>
  );
}
