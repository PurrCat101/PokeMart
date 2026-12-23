import { useEffect, useState, useMemo } from 'react';
import type { CartItem } from '../types/api';
import { lineKey, lineMaxQuantity, normalizeCart } from '../lib/cart';

export function useCart() {
  const [cart, setCart] = useState<CartItem[]>([]);
  // Load the bag from localStorage after mount, so server and client markup match.
  useEffect(() => {
    let active = true;
    queueMicrotask(() => {
      if (!active) return;
      try {
        const stored = localStorage.getItem('pokemart_cart');
        if (stored) {
          // Bags saved before items existed have no `kind`; normalizeCart treats those as Pokemon.
          setCart(normalizeCart(JSON.parse(stored)));
        }
      } catch {
        // ignore JSON parse error
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const saveCart = (newCart: CartItem[]) => {
    setCart(newCart);
    try {
      localStorage.setItem('pokemart_cart', JSON.stringify(newCart));
    } catch {
      // ignore storage quota error
    }
  };

  const addLine = (line: CartItem) => {
    const key = lineKey(line);
    const max = lineMaxQuantity(line);
    const existing = cart.find((c) => lineKey(c) === key);
    const updatedCart: CartItem[] = existing
      ? cart.map((c) =>
          lineKey(c) === key ? { ...c, quantity: Math.min(c.quantity + line.quantity, max) } : c,
        )
      : [...cart, { ...line, quantity: Math.min(line.quantity, max) }];

    saveCart(updatedCart);
  };

  const updateCartQuantity = (line: CartItem, quantity: number) => {
    if (quantity <= 0) {
      removeFromCart(line);
      return;
    }
    const key = lineKey(line);
    saveCart(
      cart.map((c) => (lineKey(c) === key ? { ...c, quantity: Math.min(quantity, lineMaxQuantity(c)) } : c)),
    );
  };

  const removeFromCart = (line: CartItem) => {
    const key = lineKey(line);
    saveCart(cart.filter((c) => lineKey(c) !== key));
  };

  const cartQuantityMap = useMemo(() => {
    const map = new Map<string, number>();
    cart.forEach((c) => map.set(lineKey(c), c.quantity));
    return map;
  }, [cart]);

  return { cart, saveCart, addLine, removeFromCart, updateCartQuantity, cartQuantityMap };
}
