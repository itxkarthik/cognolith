"use client"

import { useTheme } from "next-themes"
import { useEffect, useRef } from "react"
import { Toaster as Sonner, toast, useSonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

/** Every toast is gone within this long, even while hovered (Sonner pauses its own timer on hover) */
export const MAX_TOAST_MS = 5000

/** Starts one dismiss timer per toast; a loading toast waits until it settles into success or error. */
export function capToasts(
  toasts: readonly { id: string | number; type?: string }[],
  timed: Set<string | number>,
  dismiss: (id: string | number) => void,
) {
  for (const item of toasts) {
    if (item.type === "loading" || timed.has(item.id)) continue
    timed.add(item.id)
    setTimeout(() => {
      dismiss(item.id)
      timed.delete(item.id)
    }, MAX_TOAST_MS)
  }
}

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()
  const { toasts } = useSonner()
  const timers = useRef(new Set<string | number>())

  useEffect(() => capToasts(toasts, timers.current, toast.dismiss), [toasts])

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      icons={{
        success: (
          <CircleCheckIcon className="size-4" />
        ),
        info: (
          <InfoIcon className="size-4" />
        ),
        warning: (
          <TriangleAlertIcon className="size-4" />
        ),
        error: (
          <OctagonXIcon className="size-4" />
        ),
        loading: (
          <Loader2Icon className="size-4 animate-spin" />
        ),
      }}
      style={
        {
          "--normal-bg": "var(--popover)",
          "--normal-text": "var(--popover-foreground)",
          "--normal-border": "var(--border)",
          "--border-radius": "var(--radius)",
        } as React.CSSProperties
      }
      toastOptions={{
        classNames: {
          toast: "cn-toast",
        },
      }}
      {...props}
    />
  )
}

export { Toaster }
