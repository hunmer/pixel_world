import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"

export function InputGroup({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="input-group" className={cn("flex min-w-0 items-center rounded-md border border-input bg-background focus-within:border-ring", className)} {...props} />
}

export function InputGroupAddon({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="input-group-addon" className={cn("flex shrink-0 items-center border-s border-input px-0.5", className)} {...props} />
}
