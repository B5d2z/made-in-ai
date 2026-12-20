import { create } from 'zustand';
import type { HfMode } from '../shared/types';

export type ToastKind = 'success' | 'error' | 'info';
export type ToastItem = { id: number; message: string; kind: ToastKind };

export type HfPickerRequest = {
  mode: HfMode;
  onPick: (value: string) => void;
  title?: string;
};

export type ConfirmRequest = {
  title: string;
  body?: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  onConfirm: () => void | Promise<void>;
};

type UiState = {
  toasts: ToastItem[];
  toast: (message: string, kind?: ToastKind) => void;
  dismissToast: (id: number) => void;

  hfRequest: HfPickerRequest | null;
  openHfPicker: (request: HfPickerRequest) => void;
  closeHfPicker: () => void;

  confirmRequest: ConfirmRequest | null;
  askConfirm: (request: ConfirmRequest) => void;
  closeConfirm: () => void;

  tourOpen: boolean;
  openTour: () => void;
  closeTour: () => void;
};

let toastSeq = 0;

export const useUiStore = create<UiState>((set, get) => ({
  toasts: [],
  toast: (message, kind = 'info') => {
    const id = ++toastSeq;
    set((state) => ({ toasts: [...state.toasts.slice(-3), { id, message, kind }] }));
    setTimeout(() => { get().dismissToast(id); }, kind === 'error' ? 5200 : 3400);
  },
  dismissToast: (id) => set((state) => ({ toasts: state.toasts.filter((item) => item.id !== id) })),

  hfRequest: null,
  openHfPicker: (request) => set({ hfRequest: request }),
  closeHfPicker: () => set({ hfRequest: null }),

  confirmRequest: null,
  askConfirm: (request) => set({ confirmRequest: request }),
  closeConfirm: () => set({ confirmRequest: null }),

  tourOpen: false,
  openTour: () => set({ tourOpen: true }),
  closeTour: () => set({ tourOpen: false }),
}));

export const toast = (message: string, kind: ToastKind = 'info') => useUiStore.getState().toast(message, kind);
export const askConfirm = (request: ConfirmRequest) => useUiStore.getState().askConfirm(request);
