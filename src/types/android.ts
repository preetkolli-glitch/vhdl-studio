export interface VhdlAndroidBridge {
  isAndroid: () => boolean;
  haptic: (kind?: string) => void;
  shareText: (title: string, text: string) => void;
  saveFile: (defaultName: string, mimeType: string, content: string) => void;
  saveBase64File?: (defaultName: string, mimeType: string, base64Data: string) => void;
  shareBase64File?: (title: string, defaultName: string, mimeType: string, base64Data: string) => void;
  openFile: () => void;
  setKeepScreenOn: (enabled: boolean) => void;
  setOrientationMode?: (mode: 'portrait' | 'landscape' | 'auto') => void;
  showToast?: (msg: string) => void;
}

declare global {
  interface Window {
    vhdlAndroid?: VhdlAndroidBridge;
    __vhdlHandleBack?: () => boolean;
    __vhdlOnFileOpened?: (name: string, content: string) => void;
    __vhdlOnSaveResult?: (ok: boolean, message: string) => void;
  }
}

export function isAndroidApp(): boolean {
  try {
    return Boolean(window.vhdlAndroid?.isAndroid?.());
  } catch {
    return false;
  }
}

export function androidHaptic(kind: 'light' | 'medium' | 'error' = 'light'): void {
  try {
    window.vhdlAndroid?.haptic?.(kind);
  } catch {
    // ignore outside Android WebView
  }
}
