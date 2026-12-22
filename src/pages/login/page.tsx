import { useState, type FormEvent, useEffect } from "react";
import { useClerk, useAuth } from "@clerk/react";
import { useNavigate, Link } from "react-router-dom";
import { toast } from "sonner";

const SOCIAL_PROOF_AVATARS = [
  "https://lh3.googleusercontent.com/aida-public/AB6AXuDJnM0S3JLXLUP_1UHojCrfH8cqKvpde-V87uSadPszzehY5ygY2Hr4pukpX09B6o8S3ec5zTsPia0qK0UO6TBPKowx_9QFLHKh7dBNHf66B-mOos-iSWXReciy6TtDmCc0ScDLaG2_HFNGm3VSARi7ONRBoVVTgWAHfHHKIWUbkcDagaoBDZfBB6PjljwU7S9_kEsOBwIaCZa8XwJltW3trezA-bCnr3ZbPXpmGQC0EJJ_ZS0r6-jeBYG_STq6Sn2SOgwInAkOro0S",
  "https://lh3.googleusercontent.com/aida-public/AB6AXuAU92aFgd3hnI2M66v0NZsGmsNrL6r2CqSnQDhgn0A_5qaHNkIGil-5BDJrgQt7hyNQglXiAy0pD4-WaA1L7sRFIFT1whtLUcftqvoy_M3hTfbLPlzNHz5F36Re5pVxf-xzsiMmKqGgllZPfUSAymoYlZrW7oqUEeEV4vFGgJsi5W3-4u1yQTp3SufSC4u4e0ewjQScCYrnvq-VNH8nVfk6pO8Mim0uh91EZxQFosqupPYBrhGGpDeACevom-ytvVh1mosFIDqMGq0-",
  "https://lh3.googleusercontent.com/aida-public/AB6AXuDAHd6S2qxHlRrHUbE-RUgrxGIheJtgMHL3CRQL_emneJ59_lKY4LRD7HFejlV76NfF9DugnSptctAcln7BHWzRBS9wXCj2qzLW_MkDjaS4q9c5kazX0rfYlkb2CVP9nimjcHGk_O4kOy4a47aJrDJNh-qdYJt8_KxAgACYPOuk-rGCvcf2J5-6qHYhaS1plhJy0M9zccWMi4GKVynOrD4-G74R9fr31XXN0w3xTTVw8JZDAdOGYOsUJipJ4OfCl6UZogVcNIfDZrCu",
];

export default function LoginPage() {
  const { isSignedIn } = useAuth();
  const clerk = useClerk();
  const navigate = useNavigate();

  useEffect(() => {
    if (isSignedIn) {
      navigate("/");
    }
  }, [isSignedIn, navigate]);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [pendingVerification, setPendingVerification] = useState(false);
  const [verificationCode, setVerificationCode] = useState("");
  const [verificationStrategy, setVerificationStrategy] = useState<string>("email_code");
  // Forgot-password flow: null = normal login, "request" = ask for email, "reset" = enter code + new password
  const [resetStep, setResetStep] = useState<null | "request" | "reset">(null);
  const [newPassword, setNewPassword] = useState("");

  const clerkError = (err: unknown, fallback: string) => {
    const e = err as { errors?: { longMessage?: string; message?: string }[]; message?: string } | null;
    return e?.errors?.[0]?.longMessage || e?.errors?.[0]?.message || e?.message || fallback;
  };

  const handleSendResetCode = async (e: FormEvent) => {
    e.preventDefault();
    if (!email.trim() || !email.includes("@")) {
      return toast.error("Please enter a valid email address");
    }
    setLoading(true);
    try {
      await clerk.client.signIn.create({ strategy: "reset_password_email_code", identifier: email.trim() });
      setResetStep("reset");
      toast.success("Password reset code sent to your email.");
    } catch (err) {
      toast.error(clerkError(err, "Could not send reset code"));
    } finally {
      setLoading(false);
    }
  };

  const handleResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (verificationCode.length !== 6) return toast.error("Please enter the 6-digit code from your email");
    if (newPassword.length < 8) return toast.error("New password must be at least 8 characters");
    setLoading(true);
    try {
      const attempt = await clerk.client.signIn.attemptFirstFactor({
        strategy: "reset_password_email_code",
        code: verificationCode,
        password: newPassword,
      });
      if (attempt.status === "complete") {
        await clerk.setActive({ session: attempt.createdSessionId });
        toast.success("Password updated. You are now logged in.");
        navigate("/");
      } else {
        toast.error("Password reset needs another step. Please contact an administrator.");
      }
    } catch (err) {
      toast.error(clerkError(err, "Password reset failed"));
    } finally {
      setLoading(false);
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();

    if (!email.trim() || !email.includes("@")) {
      return toast.error("Please enter a valid email address");
    }
    if (!password) {
      return toast.error("Please enter your password");
    }

    setLoading(true);
    try {
      const signInAttempt = await clerk.client.signIn.create({
        identifier: email,
        password,
      });
      if (signInAttempt.status === "complete") {
        await clerk.setActive({ session: signInAttempt.createdSessionId });
        toast.success("Welcome back! You have successfully logged in.");
        navigate("/");
      } else if (signInAttempt.status === "needs_first_factor") {
        // Prepare email verification if required
        const factor: any = signInAttempt.supportedFirstFactors?.find(
          (f: any) => f.strategy === "email_code"
        );
        if (factor) {
          await clerk.client.signIn.prepareFirstFactor({
            strategy: "email_code",
            emailAddressId: factor.emailAddressId,
          });
          setVerificationStrategy("email_code");
          setPendingVerification(true);
          toast.success("Verification code sent to your email!");
        } else {
          toast.error("No supported email verification methods found.");
        }
      } else if (signInAttempt.status === "needs_second_factor") {
        const factor: any = signInAttempt.supportedSecondFactors?.find(
          (f: any) => f.strategy === "phone_code" || f.strategy === "email_code"
        );
        if (factor) {
          if (factor.strategy === "phone_code") {
            await clerk.client.signIn.prepareSecondFactor({
              strategy: "phone_code",
              phoneNumberId: factor.phoneNumberId,
            });
            toast.success("Verification code sent to your phone!");
            setVerificationStrategy("phone_code");
          } else {
            await clerk.client.signIn.prepareSecondFactor({
              strategy: factor.strategy,
            });
            toast.success("Verification code sent!");
            setVerificationStrategy(factor.strategy);
          }
          setPendingVerification(true);
        } else {
          toast.error("No supported 2FA verification methods found.");
        }
      } else {
        toast.error("Unsupported authentication state.");
      }
    } catch (err: any) {
      const errorMessage = err?.errors?.[0]?.longMessage || err?.errors?.[0]?.message || err?.message || "Authentication failed";
      toast.error(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  const handleVerify = async (e: FormEvent) => {
    e.preventDefault();
    if (verificationCode.length !== 6) {
      return toast.error("Please enter a valid 6-digit verification code");
    }

    setLoading(true);
    try {
      const status = clerk.client.signIn.status;
      let signInAttempt;
      
      if (status === "needs_second_factor") {
        signInAttempt = await clerk.client.signIn.attemptSecondFactor({
          strategy: verificationStrategy as any,
          code: verificationCode,
        });
      } else {
        signInAttempt = await clerk.client.signIn.attemptFirstFactor({
          strategy: verificationStrategy as any,
          code: verificationCode,
        });
      }

      if (signInAttempt.status === "complete") {
        await clerk.setActive({ session: signInAttempt.createdSessionId });
        toast.success("Verification successful! Welcome back.");
        navigate("/");
      } else {
        toast.error("Verification failed. Please try again.");
      }
    } catch (err: any) {
      const errorMessage = err?.errors?.[0]?.longMessage || err?.errors?.[0]?.message || err?.message || "Verification failed";
      toast.error(errorMessage);
    } finally {
      setLoading(false);
    }
  };

  if (resetStep) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white px-4">
        <div className="w-full max-w-md">
          <div className="text-center mb-8">
            <span className="text-headline-lg font-bold text-primary" style={{ fontFamily: "Manrope" }}>CAREER141</span>
            <h2 className="text-headline-md text-primary mt-6 mb-2" style={{ fontFamily: "Manrope" }}>Reset your password</h2>
            <p className="text-body-md text-on-surface-variant" style={{ fontFamily: "Manrope" }}>
              {resetStep === "request"
                ? "Enter your account email and we'll send you a reset code."
                : <>We sent a reset code to <strong className="text-primary">{email}</strong></>}
            </p>
          </div>

          {resetStep === "request" ? (
            <form onSubmit={handleSendResetCode} className="space-y-6">
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@company.com"
                aria-label="Email address"
                required
                className="w-full px-4 py-3 rounded-lg border border-outline-variant focus:border-primary focus:ring-4 focus:ring-primary/5 outline-none transition-all"
              />
              <div id="clerk-captcha" />
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-primary text-on-primary font-semibold py-4 rounded-full hover:shadow-lg active:scale-95 transition-all duration-200 disabled:opacity-60"
              >
                {loading ? "Sending..." : "Send reset code"}
              </button>
            </form>
          ) : (
            <form onSubmit={handleResetPassword} className="space-y-6">
              <input
                type="text"
                inputMode="numeric"
                value={verificationCode}
                onChange={(e) => setVerificationCode(e.target.value)}
                placeholder="Enter reset code"
                aria-label="Reset code"
                required
                maxLength={6}
                className="w-full px-4 py-3 rounded-lg border border-outline-variant focus:border-primary focus:ring-4 focus:ring-primary/5 outline-none transition-all text-center tracking-[0.5em] placeholder:tracking-normal"
              />
              <input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="New password (min. 8 characters)"
                aria-label="New password"
                autoComplete="new-password"
                required
                className="w-full px-4 py-3 rounded-lg border border-outline-variant focus:border-primary focus:ring-4 focus:ring-primary/5 outline-none transition-all"
              />
              <button
                type="submit"
                disabled={loading}
                className="w-full bg-primary text-on-primary font-semibold py-4 rounded-full hover:shadow-lg active:scale-95 transition-all duration-200 disabled:opacity-60"
              >
                {loading ? "Updating..." : "Set new password"}
              </button>
            </form>
          )}

          <button
            type="button"
            onClick={() => { setResetStep(null); setVerificationCode(""); setNewPassword(""); }}
            className="mt-6 w-full text-sm font-semibold text-primary underline"
          >
            Back to log in
          </button>
        </div>
      </div>
    );
  }

  if (pendingVerification) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-white px-4">
        <div className="w-full max-w-md">
          <div className="text-center mb-8">
            <span className="text-headline-lg font-bold text-primary" style={{ fontFamily: "Manrope" }}>CAREER141</span>
            <h2 className="text-headline-md text-primary mt-6 mb-2" style={{ fontFamily: "Manrope" }}>Check your email</h2>
            <p className="text-body-md text-on-surface-variant" style={{ fontFamily: "Manrope" }}>
              We sent a verification code to <strong className="text-primary">{email}</strong>
            </p>
          </div>

          <form onSubmit={handleVerify} className="space-y-6">
            <input
              type="text"
              value={verificationCode}
              onChange={(e) => setVerificationCode(e.target.value)}
              placeholder="Enter verification code"
              required
              className="w-full px-4 py-3 rounded-lg border border-outline-variant focus:border-primary focus:ring-4 focus:ring-primary/5 outline-none transition-all text-body-lg text-center tracking-[0.5em] placeholder:tracking-normal"
              maxLength={6}
            />
            <button
              type="submit"
              disabled={loading || verificationCode.length === 0}
              className="w-full bg-primary text-on-primary text-label-md font-semibold py-4 rounded-full hover:shadow-lg active:scale-95 transition-all duration-200 disabled:opacity-60"
            >
              {loading ? "Verifying..." : "Verify email"}
            </button>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col">
      <main className="flex-grow flex flex-col md:flex-row h-screen overflow-hidden">
        <section className="hidden md:flex md:w-1/2 mint-gradient relative items-center justify-center p-margin-desktop overflow-hidden">
          <div className="absolute top-0 right-0 w-64 h-64 bg-secondary-container/20 rounded-full blur-3xl -mr-32 -mt-32" />
          <div className="absolute bottom-0 left-0 w-80 h-80 bg-primary-fixed/30 rounded-full blur-3xl -ml-40 -mb-40" />
          <div className="relative z-10 max-w-md w-full">
            <div className="bg-surface-container-lowest/80 backdrop-blur-md border border-outline-variant p-10 rounded-xl shadow-[0px_12px_32px_rgba(0,0,0,0.05)] hover:scale-[1.02] transition-transform duration-500">
              <div className="flex items-center gap-2 mb-6">
                <div className="flex -space-x-2">
                  {SOCIAL_PROOF_AVATARS.map((src, i) => (
                    <img
                      key={i}
                      className="w-10 h-10 rounded-full border-2 border-surface shadow-sm object-cover"
                      src={src}
                      alt=""
                    />
                  ))}
                </div>
                <div className="flex items-center text-secondary">
                  {Array.from({ length: 5 }).map((_, i) => (
                    <span
                      key={i}
                      className="material-symbols-outlined text-[20px]"
                      style={{ fontVariationSettings: "'FILL' 1" }}
                    >
                      star
                    </span>
                  ))}
                </div>
              </div>
              <h2 className="text-headline-lg text-primary mb-4" style={{ fontFamily: "Manrope" }}>
                Trusted by 600,000 businesses
              </h2>
              <p className="text-body-lg text-on-surface-variant leading-relaxed" style={{ fontFamily: "Manrope" }}>
                Join the world's fastest-growing mail management platform. We help you scale your communications with enterprise-grade reliability and human-centric design.
              </p>
              <div className="mt-8 pt-8 border-t border-outline-variant flex gap-8">
                <div>
                  <p className="text-[24px] font-bold text-primary" style={{ fontFamily: "Manrope" }}>99.9%</p>
                  <p className="text-label-sm text-outline uppercase tracking-wider" style={{ fontFamily: "Manrope" }}>Uptime</p>
                </div>
                <div>
                  <p className="text-[24px] font-bold text-primary" style={{ fontFamily: "Manrope" }}>24/7</p>
                  <p className="text-label-sm text-outline uppercase tracking-wider" style={{ fontFamily: "Manrope" }}>Support</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section className="flex-1 bg-surface-container-lowest flex flex-col items-center justify-center px-margin-mobile md:px-margin-desktop py-margin-desktop overflow-y-auto">
            <div className="w-full max-w-[440px]">
              <div className="mb-12">
              <p className="text-headline-lg font-bold text-primary mb-2" style={{ fontFamily: "Manrope" }}>CAREER141</p>
              <h1 className="text-headline-lg text-on-surface" style={{ fontFamily: "Manrope" }}>
                Marketing made simple
              </h1>
              <p className="text-body-lg text-on-surface-variant mt-2" style={{ fontFamily: "Manrope" }}>
                Log in to your account to continue
              </p>
            </div>

            <form className="space-y-6" onSubmit={handleSubmit}>
              <div className="space-y-2">
                <label className="text-sm font-semibold text-on-surface block px-1" htmlFor="email">
                  Email address
                </label>
                <input
                  id="email"
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@company.com"
                  required
                  className="w-full px-4 py-3 rounded-lg border border-outline-variant bg-surface focus:outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/10 transition-all text-on-surface placeholder:text-outline/50"
                />
              </div>

              <div className="space-y-2">
                <div className="flex justify-between items-center px-1">
                  <label className="text-sm font-semibold text-on-surface" htmlFor="password">
                    Password
                  </label>
                  <button
                    type="button"
                    onClick={() => setResetStep("request")}
                    className="text-sm font-semibold text-primary underline underline-offset-2 hover:opacity-80"
                  >
                    Forgot password?
                  </button>
                </div>
                <div className="relative">
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    className="w-full px-4 py-3 rounded-lg border border-outline-variant bg-surface focus:outline-none focus:border-secondary focus:ring-4 focus:ring-secondary/10 transition-all text-on-surface placeholder:text-outline/50"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-outline hover:text-on-surface-variant transition-colors"
                  >
                    <span className="material-symbols-outlined">
                      {showPassword ? "visibility_off" : "visibility"}
                    </span>
                  </button>
                </div>
              </div>

              <div id="clerk-captcha" className="my-4" />

              <button
                type="submit"
                disabled={loading}
                className="w-full py-4 bg-primary text-on-primary font-semibold text-sm rounded-full hover:bg-primary-container transition-all active:scale-[0.98] shadow-sm disabled:opacity-60"
              >
                {loading ? "Please wait..." : "Log in"}
              </button>
            </form>

            <p className="mt-8 text-center text-sm text-on-surface-variant">
              Don't have an account?{" "}
              <Link to="/register" className="text-primary font-semibold underline">
                Sign up
              </Link>
            </p>
          </div>
        </section>
      </main>

      <footer className="bg-surface border-t border-outline-variant">
        <div className="flex flex-col md:flex-row justify-between items-center py-margin-mobile px-margin-desktop max-w-max-width mx-auto gap-4">
          <p className="text-sm text-secondary opacity-80 hover:opacity-100 transition-all">
            &copy; 2024 CAREER141. All rights reserved.
          </p>
          <div className="flex flex-wrap justify-center gap-6">
            {["Terms of Use", "Privacy Policy", "Cookie Settings", "Security"].map((item) => (
              <a
                key={item}
                href="#"
                className="text-sm text-on-surface-variant hover:text-primary underline transition-all"
              >
                {item}
              </a>
            ))}
          </div>
        </div>
      </footer>
    </div>
  );
}
