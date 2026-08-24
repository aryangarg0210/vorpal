"use client"

import {
  Children,
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react"
import type { PanelSize } from "react-resizable-panels"
import { PanelRightIcon } from "lucide-react"

import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from "@/components/ui/resizable"

const RIGHT_SIDEBAR_PANEL_ID = "workflow-right-sidebar"
// Viewport units, so the sidebar keeps its proportions across displays. The
// panel library reads vw against the viewport, not the panel group.
const DEFAULT_WIDTH = "22vw"
const MIN_WIDTH = "16vw"
const MAX_WIDTH = "50vw"
// Guards the canvas on narrow windows, where half the viewport would otherwise
// leave nothing to work in. It only binds below ~1200px.
const MIN_INSET_WIDTH = 320

type RightSidebarContextValue = {
  open: boolean
  /** Last width the user dragged to; what the panel remounts at. */
  mountWidth: number | string
  onPanelResize: (size: PanelSize) => void
  setOpen: (open: boolean) => void
  toggleSidebar: () => void
}

const RightSidebarContext = createContext<RightSidebarContextValue | null>(null)

function useRightSidebar() {
  const context = useContext(RightSidebarContext)
  if (!context) {
    throw new Error(
      "useRightSidebar must be used within a RightSidebarProvider."
    )
  }

  return context
}

/**
 * Owns the open state for the workflow right sidebar and lays its panels out.
 *
 * Open/closed is React state that mounts and unmounts the panel, rather than
 * the panel library's `collapsible` behavior: collapsible panels snap shut when
 * dragged past their minimum, which turns a resize into an accidental close.
 * Without it the minimum is a floor the drag simply stops at, and the trigger
 * is the only way to close.
 */
function RightSidebarProvider({
  defaultOpen = false,
  className,
  children,
  ...props
}: ComponentProps<typeof ResizablePanelGroup> & { defaultOpen?: boolean }) {
  const [open, setOpenState] = useState(defaultOpen)
  // A drag reports a width on every pointer move, which is a ref's job — but
  // the panel remounts at `mountWidth`, so the last width is promoted to state
  // on the way out, while closing.
  const widthRef = useRef<number | string>(DEFAULT_WIDTH)
  const [mountWidth, setMountWidth] = useState<number | string>(DEFAULT_WIDTH)

  const onPanelResize = useCallback((size: PanelSize) => {
    if (size.inPixels > 0) widthRef.current = size.inPixels
  }, [])

  const setOpen = useCallback((next: boolean) => {
    if (!next) setMountWidth(widthRef.current)
    setOpenState(next)
  }, [])

  const toggleSidebar = useCallback(() => setOpen(!open), [open, setOpen])

  const value = useMemo<RightSidebarContextValue>(
    () => ({ open, mountWidth, onPanelResize, setOpen, toggleSidebar }),
    [open, mountWidth, onPanelResize, setOpen, toggleSidebar]
  )

  return (
    <RightSidebarContext.Provider value={value}>
      <ResizablePanelGroup
        data-slot="right-sidebar-provider"
        orientation="horizontal"
        className={cn("min-h-0 flex-1", className)}
        {...props}
      >
        {children}
      </ResizablePanelGroup>
    </RightSidebarContext.Provider>
  )
}

/**
 * The main pane the sidebar resizes against. It also renders the toolbar, which
 * floats over the top-right of its content — inside this panel, so it tracks
 * the sidebar's edge as the sidebar is dragged, and outside the sidebar, so it
 * stays reachable while the sidebar is closed.
 *
 * Canvas actions go in `toolbar`; they are laid out ahead of the sidebar
 * trigger, which always anchors the trailing edge.
 */
function RightSidebarInset({
  className,
  children,
  toolbar,
  toolbarLeading,
  ...props
}: ComponentProps<typeof ResizablePanel> & {
  toolbar?: ReactNode
  toolbarLeading?: ReactNode
}) {
  return (
    <ResizablePanel
      data-slot="right-sidebar-inset"
      minSize={MIN_INSET_WIDTH}
      className={cn("relative flex", className)}
      {...props}
    >
      {children}
      <RightSidebarToolbar leading={toolbarLeading}>
        {toolbar}
      </RightSidebarToolbar>
    </ResizablePanel>
  )
}

/**
 * Floating container for canvas actions — run, stop, and whatever else earns a
 * place there. It sits above the canvas rather than in it, so it stays put
 * while the canvas pans and zooms.
 *
 * Two zones: `leading` renders bare, and `children` render inside a bordered
 * box. Only the box reads as a control surface.
 *
 * The trigger is pinned last, and only while the sidebar is closed: once it is
 * open, the sidebar header carries the trigger instead, so there is never a
 * second one competing a few pixels away.
 */
function RightSidebarToolbar({
  className,
  children,
  leading,
  ...props
}: ComponentProps<"div"> & { leading?: ReactNode }) {
  const { open } = useRightSidebar()
  const hasActions = Children.count(children) > 0
  const hasBox = hasActions || !open

  if (!hasBox && !leading) return null

  return (
    <div
      data-slot="right-sidebar-toolbar"
      className={cn(
        "absolute top-3 right-3 z-10 flex items-center gap-2",
        className
      )}
      {...props}
    >
      {/* Rendered outside the box below. Things that are ambient rather than
          actionable — who else is here — read as chrome about the canvas, not
          as another control to press, so they get no border or surface. */}
      {leading}
      {hasBox ? (
        <div className="flex items-center gap-1 rounded-lg border bg-background/80 p-1 shadow-sm backdrop-blur-sm">
          {children}
          {hasActions && !open ? (
            <Separator orientation="vertical" className="mx-0.5 h-5" />
          ) : null}
          {open ? null : <RightSidebarTrigger />}
        </div>
      ) : null}
    </div>
  )
}

/**
 * The panel itself. Its contents are supplied by the caller — see
 * `WorkflowOverview` for what the workflow route puts in it.
 */
function RightSidebar({
  className,
  children,
  ...props
}: ComponentProps<typeof ResizablePanel>) {
  const { open, mountWidth, onPanelResize } = useRightSidebar()

  if (!open) return null

  return (
    <>
      <ResizableHandle
        withHandle
        // Casts left, over the canvas, so the sidebar reads as sitting above it
        // rather than butting up against it.
        className="shadow-[-6px_0_16px_-6px_rgb(0_0_0/0.35)]"
      />
      <ResizablePanel
        data-slot="right-sidebar"
        id={RIGHT_SIDEBAR_PANEL_ID}
        defaultSize={mountWidth}
        minSize={MIN_WIDTH}
        maxSize={MAX_WIDTH}
        groupResizeBehavior="preserve-pixel-size"
        onResize={onPanelResize}
        className={cn("flex flex-col overflow-hidden bg-sidebar", className)}
        {...props}
      >
        {children}
      </ResizablePanel>
    </>
  )
}

function RightSidebarTrigger({
  className,
  onClick,
  ...props
}: ComponentProps<typeof Button>) {
  const { open, toggleSidebar } = useRightSidebar()

  return (
    <Button
      data-slot="right-sidebar-trigger"
      variant="ghost"
      size="icon-sm"
      aria-expanded={open}
      aria-controls={open ? RIGHT_SIDEBAR_PANEL_ID : undefined}
      className={className}
      onClick={(event) => {
        onClick?.(event)
        toggleSidebar()
      }}
      {...props}
    >
      <PanelRightIcon />
      <span className="sr-only">
        {open ? "Close right sidebar" : "Open right sidebar"}
      </span>
    </Button>
  )
}

export {
  RightSidebar,
  RightSidebarInset,
  RightSidebarProvider,
  RightSidebarToolbar,
  RightSidebarTrigger,
  useRightSidebar,
}
