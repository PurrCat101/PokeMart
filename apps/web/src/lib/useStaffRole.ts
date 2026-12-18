"use client";

import { useEffect, useState } from "react";
import { request } from "./api";

export type StaffRole = "ADMIN" | "MARKETING";

/**
 * The signed-in account's back office role, or null for a customer. It only decides what to show: the BFF checks the
 * role again on every /api/admin request. `loading` is true until the first answer, so a page does not flash "no access".
 */
export function useStaffRole(signedIn: boolean): { role: StaffRole | null; loading: boolean } {
  const [state, setState] = useState<{ role: StaffRole | null; loading: boolean }>({ role: null, loading: signedIn });

  useEffect(() => {
    let active = true;
    if (!signedIn) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reset when the user signs out; no request to wait for
      setState({ role: null, loading: false });
      return;
    }
    request<{ role?: StaffRole | null }>("/api/membership")
      .then((profile) => active && setState({ role: profile.role ?? null, loading: false }))
      .catch(() => active && setState({ role: null, loading: false }));
    return () => {
      active = false;
    };
  }, [signedIn]);

  return state;
}
