import { create } from 'zustand';
import type { HfMode } from '../shared/types';
import { splitUserError } from '../shared/utils';

export type ToastKind = 'success' | 'error' | 'info';
export type ToastItem = { id: number; message: string; kind: ToastKind; detail?: string };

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
  toast: (message: string, kind?: ToastKind, detail?: string) => void;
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
  toast: (message, kind = 'info', detail) => {
    const id = ++toastSeq;
    const parsed = kind === 'error' ? splitUserError(message) : { message, detail };
    const text = parsed.message || message;
    const extra = detail || parsed.detail;
    set((state) => ({ toasts: [...state.toasts.slice(-3), { id, message: text, kind, detail: extra }] }));
    setTimeout(() => { get().dismissToast(id); }, kind === 'error' ? (extra ? 12000 : 6400) : 3400);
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

export const toast = (message: string, kind: ToastKind = 'info', detail?: string) => useUiStore.getState().toast(message, kind, detail);
export const askConfirm = (request: ConfirmRequest) => useUiStore.getState().askConfirm(request);
