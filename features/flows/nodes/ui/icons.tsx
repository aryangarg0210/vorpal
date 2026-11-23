import {
  Asterisk,
  Braces,
  Check,
  CircleHelp,
  File,
  FileText,
  Film,
  Hash,
  Image as ImageIcon,
  Layers,
  LogIn,
  LogOut,
  Mic,
  MousePointerClick,
  Music,
  Paperclip,
  Sparkles,
  Type,
  Video,
} from "lucide-react"

/**
 * The UI half of the registry's `icon` fields.
 *
 * The registry stores an icon as a string — `"image"`, `"log-in"` — because it
 * is imported by Trigger.dev workers and by Server Actions, and a React
 * component in a node definition would drag `lucide-react` into both. This file
 * is where that string becomes something renderable, and the only place that
 * knows `lucide-react` exists.
 *
 * Rendered through a switch rather than a `Record<string, LucideIcon>` lookup
 * on purpose. Pulling a component out of a map and rendering it is creating a
 * component during render as far as React's lint rules are concerned — the
 * element's type changes with the key, so React remounts it — and the switch
 * sidesteps that with no extra cost. Adding an icon is one case either way.
 */

type IconProps = {
  /** Registry icon key, e.g. `PortTypeSpec.icon` or `NodeDefinition.icon`. */
  name: string | undefined
  className?: string
}

export function Icon({ name, className }: IconProps) {
  switch (name) {
    // Port types — keys mirror `PortTypeSpec.icon`.
    case "type":
      return <Type className={className} aria-hidden />
    case "hash":
      return <Hash className={className} aria-hidden />
    case "check":
      return <Check className={className} aria-hidden />
    case "braces":
      return <Braces className={className} aria-hidden />
    case "image":
      return <ImageIcon className={className} aria-hidden />
    case "video":
      return <Video className={className} aria-hidden />
    case "music":
      return <Music className={className} aria-hidden />
    case "file-text":
      return <FileText className={className} aria-hidden />
    case "film":
      return <Film className={className} aria-hidden />
    case "paperclip":
      return <Paperclip className={className} aria-hidden />
    case "asterisk":
      return <Asterisk className={className} aria-hidden />
    case "file":
      return <File className={className} aria-hidden />

    // Node and palette icons.
    case "log-in":
      return <LogIn className={className} aria-hidden />
    case "log-out":
      return <LogOut className={className} aria-hidden />
    case "sparkles":
      return <Sparkles className={className} aria-hidden />
    case "mouse-pointer-click":
      return <MousePointerClick className={className} aria-hidden />
    case "mic":
      return <Mic className={className} aria-hidden />
    case "layers":
      return <Layers className={className} aria-hidden />

    // A node shipped ahead of its icon should still be usable, and a blank slot
    // in a row of icons reads as a layout bug rather than a missing asset.
    default:
      return <CircleHelp className={className} aria-hidden />
  }
}
