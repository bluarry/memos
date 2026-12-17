export const FOCUS_MODE_STYLES = {
  backdrop: "fixed inset-0 bg-mu-overlay backdrop-blur-sm z-(--mu-layer-overlay)",
  container: {
    // Full-screen editing: the session covers the whole viewport, no max-width.
    base: "fixed inset-0 z-50 w-full h-full max-w-none mx-0 rounded-none border-0 overflow-y-auto pt-2 pb-4 sm:px-6",
    spacing: "top-0 left-0 right-0 bottom-0",
  },
  /** The view transition name the session's frame carries while focus mode toggles (see editor.css). */
  transitionName: "memo-focus-mode",
} as const;
