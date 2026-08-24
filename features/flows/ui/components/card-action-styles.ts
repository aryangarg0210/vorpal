/**
 * Shared look for the two overlay affordances on a workflow card (thumbnail
 * picker, kebab menu).
 *
 * Reveal rules, in the order Tailwind emits them:
 *  - always visible below `md` (no hover on touch),
 *  - hidden until the card is hovered on `md`+, then 85% opacity,
 *  - 100% while either popup is open, or while the icon itself is
 *    hovered/focused.
 */
export const cardActionButtonClassName =
  "pointer-events-auto shadow-xs transition-opacity duration-150 opacity-100 md:opacity-0 md:group-hover/card:opacity-85 md:group-has-data-popup-open/card:opacity-100 md:hover:opacity-100 md:focus-visible:opacity-100 md:data-popup-open:opacity-100"
