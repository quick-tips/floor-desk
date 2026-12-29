import { createContext, useContext } from "react";

/** window.prompt is not available in Electron; PromptProvider (components/ui) renders a modal instead. */
export type PromptFn = (
  title: string,
  opts?: { defaultValue?: string; label?: string; okLabel?: string }
) => Promise<string | null>
export const PromptCtx = createContext<PromptFn>(async () => null)

export function usePrompt(): PromptFn {
  return useContext(PromptCtx)
}
