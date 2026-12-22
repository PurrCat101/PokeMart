'use client';

import React, { createContext, useContext, useMemo, useState } from 'react';
import { useSession } from './useSession';
import { useCart } from './useCart';
import { useCheckout } from './useCheckout';
import { readStored, writeStored } from '../lib/safe-storage';
import { Alert, Button } from '../components/ui';
import type { AuthUser, CartItem, KycStatus, WalletData } from '../types/api';
import { Header } from '../components/Header';
import { CartDrawer } from '../components/CartDrawer';
import { KycBanner } from '../components/KycBanner';
import { KycPromptModal } from '../components/KycPromptModal';
import { KycVerificationView } from '../components/KycVerificationView';
import { LoginModal } from '../components/LoginModal';
import { SessionBanner } from '../components/SessionBanner';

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
  /** Same, after a confirmed transaction: never rejects, and warns that the balance may be old. */
  refreshAccountSafely: () => Promise<void>;
  addLine: (line: CartItem) => void;
  buyNow: (line: CartItem) => void;
  openLogin: () => void;
}

const AppContext = createContext<AppState | null>(null);

export function useApp(): AppState {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside <AppProvider>');
  return value;
}

/** Session, bag, checkout, login and verification, plus the header and modals around every page. */
export function AppProvider({ children }: { children: React.ReactNode }) {
  const {
    user,
    sessionReady,
    sessionError,
    wallet,
    kyc,
    setKyc,
    refreshAccount,
    refreshAccountSafely,
    syncSession,
    staleFor,
    login,
    handleLogout,
  } = useSession();
  const { cart, saveCart, addLine, removeFromCart, updateCartQuantity, cartQuantityMap } = useCart();
  const { checkoutLines, setCheckoutLines, purchaseVersion, executeCheckout } = useCheckout(
    user,
    cart,
    saveCart,
    refreshAccountSafely,
  );
  const [isLoginOpen, setIsLoginOpen] = useState(false);

  const [isCartOpen, setIsCartOpen] = useState(false);
  const [buyNowAfterLogin, setBuyNowAfterLogin] = useState<CartItem | null>(null);
  const [isVerifying, setIsVerifying] = useState(false);
  // Which account dismissed the "verify your identity" popup this session.
  const [kycPromptDismissedFor, setKycPromptDismissedFor] = useState<string | null>(
    () => readStored('session', 'pokemart_kyc_prompt_dismissed').value,
  );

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
    await login(credentials);
    if (buyNowAfterLogin) {
      addLine(buyNowAfterLogin);
      setIsCartOpen(true);
      setBuyNowAfterLogin(null);
    }
  };

  const needsVerificationPrompt =
    !!user &&
    kyc?.status === 'ACTIVE' &&
    kyc.level === 0 &&
    kycPromptDismissedFor !== user.userId &&
    !isVerifying &&
    !isLoginOpen &&
    checkoutLines === null;
  const dismissKycPrompt = () => {
    if (!user) return;
    setKycPromptDismissedFor(user.userId);
    writeStored('session', 'pokemart_kyc_prompt_dismissed', user.userId);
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
      refreshAccountSafely,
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
        <main
          id="main"
          tabIndex={-1}
          data-testid="app-main"
          className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-6 outline-none sm:px-6 md:pb-10 lg:px-8"
        >
          {user && staleFor === user.userId && (
            <Alert
              tone="warn"
              title="Wallet balance may be out of date"
              data-testid="account-stale-warning"
              action={
                <Button onClick={refreshAccountSafely} data-testid="account-refresh">
                  Refresh balance
                </Button>
              }
            >
              We could not reload your account. Completed payments and orders are unchanged; check your wallet
              history or My orders.
            </Alert>
          )}
          {sessionError && (
            <SessionBanner reference={sessionError.reference} onRetry={() => void syncSession()} />
          )}
          {user && !showVerification && <KycBanner kyc={kyc} onRetry={() => setIsVerifying(true)} />}

          {showVerification ? (
            <KycVerificationView
              onBack={() => setIsVerifying(false)}
              onSubmitted={(next) => {
                setKyc(next);
                setIsVerifying(false);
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
      </div>
    </AppContext.Provider>
  );
}
