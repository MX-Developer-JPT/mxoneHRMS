import { NewYearCard } from '@/components/NewYearTheme';
import { TAGLINE } from '@/lib/brand';
import React, { useState } from "react";
import { Link } from "react-router-dom";
import { base44 } from "@/api/base44Client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Mail, Lock, Loader2, Sun, Moon, Eye, EyeOff, ArrowRight } from "lucide-react";
import { useTheme } from "next-themes";

export default function Login() {
  const [email,    setEmail]    = useState("");
  const [password, setPassword] = useState("");
  const [showPw,   setShowPw]   = useState(false);
  const [error,    setError]    = useState("");
  const [loading,  setLoading]  = useState(false);
  const { theme, setTheme } = useTheme();

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setLoading(true);
    try {
      await base44.auth.loginViaEmailPassword(email, password);
      window.location.href = "/";
    } catch (err) {
      setError(err.message || "Invalid email or password. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="app-canvas min-h-dvh flex flex-col lg:flex-row relative"
      style={{ paddingBottom: 'env(safe-area-inset-bottom)' }}
    >
      {/* Theme toggle */}
      <button
        onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
        className="fixed top-4 right-4 z-20 p-2.5 rounded-xl border border-border bg-card/90 backdrop-blur-sm hover:bg-muted transition-colors shadow-sm"
        style={{ marginTop: 'env(safe-area-inset-top)' }}
        aria-label="Toggle theme"
      >
        {theme === "dark" ? <Sun className="w-4 h-4 text-gold-300" /> : <Moon className="w-4 h-4 text-gold-700" />}
      </button>

      {/* Brand panel */}
      <aside className="brand-panel lg:border-r lg:border-gold-200 dark:lg:border-white/10 relative overflow-hidden flex flex-col items-center text-center lg:items-start lg:text-left justify-between gap-8 px-8 pt-10 pb-14 lg:w-[46%] lg:min-h-dvh lg:p-14 xl:p-20"
        style={{ paddingTop: 'calc(env(safe-area-inset-top) + 2.5rem)' }}>
        <div className="flex items-center gap-3">
          <img src="/maxvolt-logo.jpg?v=8" alt="Maxvolt One" className="h-14 w-14 lg:h-16 lg:w-16 rounded-2xl bg-white p-1 object-contain ring-1 ring-gold-400/60 shadow-gold" />
          <span className="font-display text-2xl font-extrabold">Maxvolt <span className="gold-text">One</span></span>
        </div>
        <div className="max-w-md">
          <p className="font-display text-3xl lg:text-5xl font-extrabold leading-[1.12] tracking-tight">Your work day,<br /><span className="gold-text">beautifully organised.</span></p>
          <hr className="gold-rule mt-6 w-40 mx-auto lg:mx-0" />
          <p className="mt-5 hidden lg:block text-[15px] leading-relaxed text-muted-foreground dark:text-white/60">Attendance, leave, payroll, performance and learning — one secure place for everyone at Maxvolt.</p>
          <ul className="mt-8 hidden lg:grid grid-cols-2 gap-3 text-sm text-foreground dark:text-white/75">
            {["Mark attendance", "Apply for leave", "Payslips & letters", "Goals & learning"].map((x) => (
              <li key={x} className="flex items-center gap-2.5 rounded-xl bg-card/80 px-3.5 py-3 ring-1 ring-inset ring-gold-400/30 shadow-sm dark:bg-white/[0.05] dark:ring-white/10"><span className="h-1.5 w-1.5 rounded-full bg-gold-400" />{x}</li>
            ))}
          </ul>
        </div>
        <p className="hidden lg:block text-xs tracking-wide text-muted-foreground dark:text-white/40">{TAGLINE} · Maxvolt Energy Industries Limited</p>
      </aside>

      <main className="flex-1 flex flex-col items-center justify-center px-5 pb-8 lg:py-12">
      <div className="w-full max-w-md relative z-10 -mt-8 lg:mt-0">
        <NewYearCard className="mb-4" />
        {/* Card */}
        <div className="bg-card rounded-3xl border border-border/70 shadow-xl p-7 sm:p-9">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-foreground tracking-tight">Welcome back</h1>
          <p className="text-muted-foreground mt-1.5 mb-7 text-sm">Sign in to Maxvolt One</p>
          {/* Error */}
          {error && (
            <div className="mb-5 px-4 py-3 rounded-xl bg-destructive/10 border border-destructive/20 text-destructive text-sm font-medium flex items-start gap-2">
              <span className="mt-0.5 flex-shrink-0">⚠</span>
              <span>{error}</span>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-5">
            {/* Email */}
            <div className="space-y-1.5">
              <Label htmlFor="email" className="text-sm font-semibold text-foreground">Email address</Label>
              <div className="relative">
                <Mail className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
                <Input
                  id="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoFocus
                  placeholder="you@maxvolt.in"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="pl-10 h-12 rounded-xl bg-muted/40 focus:bg-card transition-colors text-base"
                  required
                />
              </div>
            </div>

            {/* Password */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor="password" className="text-sm font-semibold text-foreground">Password</Label>
                <Link
                  to="/forgot-password"
                  className="text-xs text-gold-700 dark:text-gold-300 font-semibold hover:underline underline-offset-2"
                >
                  Forgot password?
                </Link>
              </div>
              <div className="relative">
                <Lock className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
                <Input
                  id="password"
                  type={showPw ? "text" : "password"}
                  autoComplete="current-password"
                  placeholder="••••••••"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="pl-10 pr-11 h-12 rounded-xl bg-muted/40 focus:bg-card transition-colors text-base"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPw(!showPw)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 p-1 text-muted-foreground hover:text-foreground transition-colors"
                  aria-label={showPw ? "Hide password" : "Show password"}
                >
                  {showPw ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {/* Submit */}
            <button
              type="submit"
              disabled={loading}
              className="gold-fill w-full h-12 rounded-xl font-display font-bold text-sm flex items-center justify-center gap-2 shadow-gold hover:brightness-105 active:scale-[0.98] transition-all duration-150 disabled:opacity-60 disabled:cursor-not-allowed"
            >
              {loading ? (
                <><Loader2 className="w-4 h-4 animate-spin" /> Signing in…</>
              ) : (
                <>Sign in <ArrowRight className="w-4 h-4" /></>
              )}
            </button>
          </form>
        </div>

        {/* Footer */}
        <p className="text-center text-sm text-muted-foreground mt-6 font-medium">
          New joiner? Use the onboarding link HR emailed you — accounts are created by invitation only.
        </p>

        <p className="text-center text-xs text-muted-foreground/50 mt-4">
          <a href="/PrivacyPolicy" className="hover:underline underline-offset-2">Privacy Policy</a>
          {" · "}
          <a href="/TermsOfService" className="hover:underline underline-offset-2">Terms of Service</a>
          {" · "}
          <a href="/DeleteAccountRequest" className="hover:underline underline-offset-2">Delete Account</a>
          {" · "}
          <a href="/Support" className="hover:underline underline-offset-2">Support</a>
        </p>

        <p className="text-center text-xs text-muted-foreground/50 mt-2">
          Maxvolt Energy Industries Limited
        </p>
      </div>
      </main>
    </div>
  );
}
