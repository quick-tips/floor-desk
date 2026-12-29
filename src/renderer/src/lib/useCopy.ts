import { useState } from "react";

/** Copies text to the clipboard; `copied` is true for `ms` after, for a check mark on the button. */
export function useCopy(ms = 1500): { copied: boolean; copy: (text: string) => void } {
  const [copied, setCopied] = useState(false)
  const copy = (text: string): void => {
    void navigator.clipboard.writeText(text).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), ms)
    })
  }
  return { copied, copy }
}
