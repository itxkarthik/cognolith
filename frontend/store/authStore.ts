import { create } from "zustand";

import { claimOfflineCache, clearOfflineCache } from "@/lib/utils/offlineCache";
import type { User } from "@/types";

interface AuthState {
	user: User | null;
	isAuthenticated: boolean;
	hasHydrated: boolean;
	setAuth: (payload: { user: User }) => void;
	setUser: (user: User | null) => void;
	clearAuth: () => void;
	setHasHydrated: (hasHydrated: boolean) => void;
}

export const useAuthStore = create<AuthState>((set) => ({
	user: null,
	isAuthenticated: false,
	hasHydrated: false,
	setAuth: ({ user }) => {
		void claimOfflineCache(user.id);
		set({ user, isAuthenticated: true });
	},
	setUser: (user) => set({ user }),
	clearAuth: () => {
		void clearOfflineCache();
		set({
			user: null,
			isAuthenticated: false,
		});
	},
	setHasHydrated: (hasHydrated) => set({ hasHydrated }),
}));

/** Runs `reset` when the signed-in account changes (sign-out, an expired session, or another account), so no store keeps its data */
export function onAccountChange(reset: () => void): void {
	useAuthStore.subscribe((state, previous) => {
		if (previous.user && state.user?.id !== previous.user.id) reset();
	});
}

/** Remembers who is signed in now; the returned check is false once that account signs out or another signs in */
export function sameAccount(): () => boolean {
	const id = useAuthStore.getState().user?.id;
	return () => id !== undefined && useAuthStore.getState().user?.id === id;
}
