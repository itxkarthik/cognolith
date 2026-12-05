"use client"

import { useTheme } from "next-themes"
import { useEffect, useRef } from "react"
import { Toaster as Sonner, toast, useSonner, type ToasterProps } from "sonner"
import { CircleCheckIcon, InfoIcon, TriangleAlertIcon, OctagonXIcon, Loader2Icon } from "lucide-react"

/** Every toast is gone within this long, even while hovered (Sonner pauses its own timer on hover) */
const MAX_TOAST_MS = 5000

const Toaster = ({ ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme()
  const { toasts } = useSonner()
  const timers = useRef(new Set<string | number>())

  useEffect(() => {
    for (const item of toasts) {
      // A loading toast waits until it settles into success or error, then gets its 5 seconds
      if (item.type === "loading" || timers.current.has(item.id)) continue
      timers.current.add(item.id)
      setTimeout(() => {
        toast.dismiss(item.id)
        timers.current.delete(item.id)
      }, MAX_TOAST_MS)
    }
  }, [toasts])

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
