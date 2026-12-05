/**
 * The contract every control renderer satisfies.
 *
 * One shape for all of them, so `ControlRenderer` can dispatch on `kind`
 * without knowing what it is rendering, and so a node never wires a control by
 * hand. Adding a control kind means adding a component with these props and one
 * entry in the map — no consumer changes.
 */

import type {
  ControlDescriptor,
  PortArity,
  PortTypeId,
  PortValidation,
  PortValue,
} from "../../registries"

export type ControlProps = {
  /** DOM id, paired with the row's label for assistive tech. */
  id: string
  control: ControlDescriptor
  /** The port's declared types — an uploader derives its `accept` from these. */
  types: readonly PortTypeId[]
  arity?: PortArity
  validation?: PortValidation
  value: PortValue | undefined
  /** True while the port is wired: upstream owns the value, so the editor locks. */
  disabled: boolean
  /**
   * Records a local edit.
   *
   * `commit: true` writes through to the graph immediately. Discrete choices —
   * ticking a box, picking a file — take effect at once because there is no
   * half-typed state to protect. Free text debounces instead, so a paragraph is
   * one shared-document mutation rather than one per keystroke.
   */
  onChange: (value: PortValue, options?: { commit?: boolean }) => void
  /** Flushes a pending debounce. Wired to `onBlur`. */
  onFlush: () => void
}
