"use client";

import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { api, ApiError, clearToken, errorReference, hasAccessToken, onSignedOutElsewhere, refreshSession } from "../lib/api";
import { PurchaseAttempts } from "../lib/purchase-attempts";
import { lineKey, lineMaxQuantity, lineRequiredKyc, normalizeCart, verificationNameTh } from "../lib/cart";
import type { AuthUser, CartItem, CheckoutFailure, CheckoutLineRequest, CheckoutReceipt, KycStatus, WalletData } from "../types/api";
import { Header } from "../components/Header";
import { CartDrawer } from "../components/CartDrawer";
import { KycBanner } from "../components/KycBanner";
import { KycPromptModal } from "../components/KycPromptModal";
import { KycVerificationView } from "../components/KycVerificationView";
import { LoginModal } from "../components/LoginModal";
import { SessionBanner } from "../components/SessionBanner";
import { Toast, ToastMessage } from "../components/Toast";

interface AppState {
  user: AuthUser | null;
  /** False until the first session check answers, so pages do not flash a "sign in" prompt on reload. */
  sessionReady: boolean;
  /** True when the saved sign-in could not be checked (service unavailable). Pages must not show "sign in" then. */
  sessionUnavailable: boolean;
  cartQuantityMap: Map<string, number>;
  /** Bumps after every checkout so the catalog can reload its stock. */
  purchaseVersion: number;
  wallet: WalletData | null;
  /** null = unknown (signed out, or the KYC service is unavailable). */
  kyc: KycStatus | null;
  /** Opens the verification form in place of the current page. */
  startVerification: () => void;
  /** Re-reads the wallet and verification status (after a top-up or purchase). */
  refreshAccount: () => Promise<void>;
  addLine: (line: CartItem) => void;
  buyNow: (line: CartItem) => void;
  openLogin: () => void;
}

const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const value = useContext(AppContext);
  if (!value) throw new Error("useApp must be used inside <AppProvider>");
  return value;
}

/** Session, bag, checkout, login and verification, plus the header and modals around every page. */
export function AppProvider({ children }: { children: React.ReactNode }) {

  const [user, setUser] = useState<AuthUser | null>(null);
  const [sessionReady, setSessionReady] = useState(false);
  // Set when the saved sign-in could not be checked because the service was unavailable (not a 401).
  const [sessionError, setSessionError] = useState<{ reference?: string } | null>(null);
  const [wallet, setWallet] = useState<WalletData | null>(null);
  const [isLoginOpen, setIsLoginOpen] = useState(false);

  const [cart, setCart] = useState<CartItem[]>([]);
  const [isCartOpen, setIsCartOpen] = useState(false);
  // null = the cart shows its list. Set to the lines being reviewed in the review-and-pay step.
  const [checkoutLines, setCheckoutLines] = useState<CartItem[] | null>(null);
  const [buyNowAfterLogin, setBuyNowAfterLogin] = useState<CartItem | null>(null);
  const [purchaseVersion, setPurchaseVersion] = useState(0);

  // null = unknown (signed out, or the KYC service is unavailable).
  const [kyc, setKyc] = useState<KycStatus | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  // Which account dismissed the "verify your identity" popup this session.
  const [kycPromptDismissedFor, setKycPromptDismissedFor] = useState<string | null>(() =>
    typeof window === "undefined" ? null : sessionStorage.getItem("pokemart_kyc_prompt_dismissed"),
  );

  const [toast, setToast] = useState<ToastMessage | null>(null);
  // One purchaseId per bag line until its outcome is known, so a retry after a lost answer cannot charge twice.
  const purchaseAttempts = useRef(new PurchaseAttempts());

  // Load the bag from localStorage after mount, so server and client markup match.
  useEffect(() => {
    try {
      const stored = localStorage.getItem("pokemart_cart");
      if (stored) {
        // Bags saved before items existed have no `kind`; normalizeCart treats those as Pokemon.
        // eslint-disable-next-line react-hooks/set-state-in-effect -- localStorage only exists in the browser
        setCart(normalizeCart(JSON.parse(stored)));
      }
    } catch {
      // ignore JSON parse error
    }
  }, []);

  const saveCart = (newCart: CartItem[]) => {
    setCart(newCart);
    try {
      localStorage.setItem("pokemart_cart", JSON.stringify(newCart));
    } catch {
      // ignore storage quota error
    }
  };

  const refreshAccount = useCallback(async () => {
    const account = await api.getAccountInfo();
    setWallet(account.wallet);
    setKyc(account.kyc);
  }, []);

  const syncSession = useCallback(async () => {
    try {
      // No access token in memory (fresh page load): try to restore the session from the refresh cookie first.
      if (!hasAccessToken() && !(await refreshSession())) {
        throw new ApiError(401, "UNAUTHORIZED", "Please sign in to continue.", undefined, [], false);
      }
      const account = await api.getAccountInfo();
      setUser(account.user);
      setWallet(account.wallet);
      setKyc(account.kyc);
      setSessionError(null);
    } catch (err) {
      if (err instanceof ApiError && err.status !== 401 && hasAccessToken()) {
        // The service is unavailable, so we do not know whether the saved sign-in is still good.
        // Keep whatever we already show; do not pretend the user signed out.
        setSessionError({ reference: err.reference });
      } else {
        // 401 (expired or missing token), or nothing saved to check: signed out.
        if (err instanceof ApiError && err.status === 401) clearToken();
        setUser(null);
        setWallet(null);
        setKyc(null);
        setSessionError(null);
      }
    } finally {
      setSessionReady(true);
    }
  }, []);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- session check on mount; sets its own ready flag
    void syncSession();
  }, [syncSession]);

  // Another tab signed out: drop the signed-in state here too.
  useEffect(() => onSignedOutElsewhere(() => {
    setUser(null);
    setWallet(null);
    setKyc(null);
    setSessionError(null);
  }), []);

  const lineName = (line: CartItem) => (line.kind === "pokemon" ? line.item.pokemon.name : line.item.name.replaceAll("-", " "));

  const addLine = (line: CartItem) => {
    const key = lineKey(line);
    const max = lineMaxQuantity(line);
    const existing = cart.find((c) => lineKey(c) === key);
    const updatedCart: CartItem[] = existing
      ? cart.map((c) => (lineKey(c) === key ? { ...c, quantity: Math.min(c.quantity + line.quantity, max) } : c))
      : [...cart, { ...line, quantity: Math.min(line.quantity, max) }];

    saveCart(updatedCart);
    setToast({
      id: crypto.randomUUID(),
      type: "success",
      title: `Added ${lineName(line)} × ${line.quantity} to cart`,
      message: `Total items in cart: ${updatedCart.reduce((a, b) => a + b.quantity, 0)}`,
    });
  };

  const updateCartQuantity = (line: CartItem, quantity: number) => {
    if (quantity <= 0) {
      removeFromCart(line);
      return;
    }
    const key = lineKey(line);
    saveCart(cart.map((c) => (lineKey(c) === key ? { ...c, quantity: Math.min(quantity, lineMaxQuantity(c)) } : c)));
  };

  const removeFromCart = (line: CartItem) => {
    const key = lineKey(line);
    saveCart(cart.filter((c) => lineKey(c) !== key));
  };

  // "Buy now" puts the line in the cart and opens Your Cart, so the buyer reviews it before paying there.
  const buyNow = (line: CartItem) => {
    if (!user) {
      setBuyNowAfterLogin(line);
      setIsLoginOpen(true);
      return;
    }
    addLine(line);
    setIsCartOpen(true);
  };

  const handleLogin = async (credentials: { email: string; password: string }) => {
    const res = await api.login(credentials);
    purchaseAttempts.current.clear(); // ids belong to one account
    setUser(res.user);
    const account = await api.getAccountInfo();
    setWallet(account.wallet);
    setKyc(account.kyc);
    if (buyNowAfterLogin) {
      addLine(buyNowAfterLogin);
      setIsCartOpen(true);
      setBuyNowAfterLogin(null);
    }
    setToast({
      id: crypto.randomUUID(),
      type: "success",
      title: "Trainer Authenticated",
      message: `Signed in as ${res.user.displayName}`,
    });
  };

  const handleLogout = () => {
    void api.logout();
    purchaseAttempts.current.clear();
    setUser(null);
    setWallet(null);
    setKyc(null);
    setToast({
      id: crypto.randomUUID(),
      type: "info",
      title: "Session Terminated",
      message: "Trainer logged out safely.",
    });
  };

  // Buys the whole bag in one request, so it is all-or-nothing: either every line is bought, or none is and the
  // wallet, stock and inventory are untouched. One checkoutId per bag is kept across uncertain tries, so a retry
  // after a lost answer gets the stored result back instead of buying the bag twice.
  const executeCheckout = async (lines: CartItem[], onProgress: (current: number, total: number, itemName: string) => void) => {
    const completed: CheckoutReceipt[] = [];
    const errors: CheckoutFailure[] = [];
    onProgress(1, 1, "your cart");

    const { checkoutId } = purchaseAttempts.current.begin(lines);
    try {
      const result = await api.createCheckout(
        checkoutId,
        lines.map((line) => ({
          ...(line.kind === "pokemon" ? { pokemonId: line.item.pokemon.id } : { itemId: line.item.id }),
          quantity: line.quantity,
        })) as CheckoutLineRequest[],
      );
      // The server returns one purchase per line, in the order of the bag it first received.
      result.purchases.forEach((purchase, i) => {
        const line = lines.find((l) => (purchase.kind === "POKEMON" ? l.kind === "pokemon" && l.item.pokemon.id === purchase.pokemon?.id : l.kind === "item" && l.item.id === purchase.item?.id)) ?? lines[i];
        completed.push({
          purchaseId: purchase.purchaseId,
          kind: line.kind,
          name: (line.kind === "pokemon" ? purchase.pokemon?.name : purchase.item?.name.replaceAll("-", " ")) ?? lineName(line),
          quantity: purchase.quantity,
          totalPrice: purchase.pricing.totalPrice,
        });
      });
      purchaseAttempts.current.settle(lines);
    } catch (checkoutErr) {
      // A 5xx, a timeout or a lost connection can mean the whole bag was bought. Only a clear rejection frees the id.
      const uncertain = checkoutErr instanceof ApiError && (checkoutErr.status >= 500 || checkoutErr.code === "NETWORK_ERROR");
      if (!uncertain) purchaseAttempts.current.settle(lines);

      const message =
        checkoutErr instanceof ApiError && checkoutErr.code === "KYC_LEVEL_REQUIRED"
          ? `ต้อง${verificationNameTh(Math.max(...lines.map(lineRequiredKyc)))}ก่อนจึงจะซื้อได้`
          : checkoutErr instanceof Error && checkoutErr.message
            ? checkoutErr.message
            : "Order rejected by server.";
      // Nothing was bought, so every line fails together with the same reason.
      lines.forEach((line) => errors.push({ key: lineKey(line), name: lineName(line), error: message, reference: errorReference(checkoutErr), uncertain }));
    }

    try {
      const account = await api.getAccountInfo();
      setWallet(account.wallet);
      setKyc(account.kyc);
    } catch {
      // ignore
    }
    if (completed.length > 0) setPurchaseVersion((n) => n + 1);

    // Remove successfully purchased lines from the bag (a no-op for "Buy now" lines)
    if (completed.length > 0) {
      const failedKeys = new Set(errors.map((e) => e.key));
      const boughtKeys = new Set(lines.map(lineKey).filter((k) => !failedKeys.has(k)));
      saveCart(cart.filter((c) => !boughtKeys.has(lineKey(c))));
    }

    return { completed, errors };
  };

  const cartQuantityMap = useMemo(() => {
    const map = new Map<string, number>();
    cart.forEach((c) => map.set(lineKey(c), c.quantity));
    return map;
  }, [cart]);

  const needsVerificationPrompt =
    !!user && kyc?.status === "ACTIVE" && kyc.level === 0 && kycPromptDismissedFor !== user.userId && !isVerifying && !isLoginOpen && checkoutLines === null;
  const dismissKycPrompt = () => {
    if (!user) return;
    setKycPromptDismissedFor(user.userId);
    try {
      sessionStorage.setItem("pokemart_kyc_prompt_dismissed", user.userId);
    } catch {
      // ignore storage errors
    }
  };

  const value = useMemo<AppState>(
    () => ({
      user,
      sessionReady,
      sessionUnavailable: sessionError !== null,
      cartQuantityMap,
      purchaseVersion,
      wallet,
      kyc,
      startVerification: () => setIsVerifying(true),
      refreshAccount,
      addLine,
      buyNow,
      openLogin: () => setIsLoginOpen(true),
    }),
    // addLine and buyNow close over the bag and the signed-in user, so they change with them.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [user, sessionReady, sessionError, cartQuantityMap, purchaseVersion, wallet, kyc, cart],
  );

  const showVerification = isVerifying && !!user;

  return (
    <AppContext.Provider value={value}>
      <div data-testid="app-shell" className="flex min-h-dvh flex-col">
        <Header
          user={user}
          wallet={wallet}
          kyc={kyc}
          onStartVerification={() => setIsVerifying(true)}
          cartCount={cart.reduce((acc, c) => acc + c.quantity, 0)}
          onOpenCart={() => setIsCartOpen(true)}
          onOpenLogin={() => setIsLoginOpen(true)}
          onLogout={handleLogout}
          onNavigate={() => setIsVerifying(false)}
        />

        {/* pb-24 clears the fixed mobile tab bar */}
        <main id="main" tabIndex={-1} data-testid="app-main" className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-6 outline-none sm:px-6 md:pb-10 lg:px-8">
          {sessionError && <SessionBanner reference={sessionError.reference} onRetry={() => void syncSession()} />}
          {user && !showVerification && <KycBanner kyc={kyc} onRetry={() => setIsVerifying(true)} />}

          {showVerification ? (
            <KycVerificationView
              onBack={() => setIsVerifying(false)}
              onSubmitted={(next) => {
                setKyc(next);
                setIsVerifying(false);
                setToast({
                  id: crypto.randomUUID(),
                  type: "info",
                  title: "Verification sent",
                  message: "We are reviewing your details.",
                });
              }}
            />
          ) : (
            children
          )}
        </main>

        <CartDrawer
          isOpen={isCartOpen}
          onClose={() => {
            setIsCartOpen(false);
            setCheckoutLines(null);
          }}
          cart={cart}
          wallet={wallet}
          user={user}
          kyc={kyc}
          onUpdateQuantity={updateCartQuantity}
          onRemoveItem={removeFromCart}
          onClearCart={() => saveCart([])}
          onProceedToCheckout={() => setCheckoutLines(cart)}
          checkoutLines={checkoutLines}
          onBackToCart={() => setCheckoutLines(null)}
          onExecuteCheckout={executeCheckout}
          onCheckoutDone={() => {
            setCheckoutLines(null);
            setIsCartOpen(false);
          }}
          onOpenLogin={() => {
            setIsCartOpen(false);
            setIsLoginOpen(true);
          }}
        />

        {isLoginOpen && (
          <LoginModal
            isOpen={isLoginOpen}
            onClose={() => {
              setIsLoginOpen(false);
              setBuyNowAfterLogin(null);
            }}
            onLoginSuccess={handleLogin}
          />
        )}

        {needsVerificationPrompt && (
          <KycPromptModal
            onLater={dismissKycPrompt}
            onVerifyNow={() => {
              dismissKycPrompt();
              setIsCartOpen(false);
              setIsVerifying(true);
            }}
          />
        )}

        <Toast toast={toast} onClose={() => setToast(null)} />
      </div>
    </AppContext.Provider>
  );
}
