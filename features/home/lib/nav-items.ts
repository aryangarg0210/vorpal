import { Bot, Globe, MessageSquare, Wrench, Workflow } from "lucide-react"

export const navItems = [
  { title: "Chat", icon: MessageSquare, href: "/chat" },
  { title: "Flows", icon: Workflow, href: "/flows" },
  { title: "Tools", icon: Wrench, href: "/tools" },
  { title: "Browser", icon: Globe, href: "/browser" },
  { title: "Agents", icon: Bot, href: "/agents" },
] as const
