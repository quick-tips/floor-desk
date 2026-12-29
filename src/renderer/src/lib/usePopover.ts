import { type RefObject, useEffect, useRef, useState } from "react";

/** Whether a popover is open; a click outside `root` (its button and the popover) or Esc closes it. */
export function usePopover<T extends HTMLElement>(): {
  root: RefObject<T | null>
  open: boolean
  setOpen: (open: boolean) => void
} {
  const root = useRef<T>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const onPointer = (e: PointerEvent): void => {
      if (!root.current?.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onPointer)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onPointer)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])
  return { root, open, setOpen }
}
