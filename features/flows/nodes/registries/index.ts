/**
 * Public surface of the node registry.
 *
 * Everything here is React-free and dependency-free, so this is a safe import
 * from a client component, a Server Action, or a Trigger.dev task alike. Two
 * rules keep it that way, and both are worth enforcing in review:
 *
 *   1. Nothing under `registries/` may import a component, `@xyflow/react`, or
 *      anything from `features/flows/ui`.
 *   2. A definition holds data only. Behaviour is registered elsewhere and
 *      looked up by node type — renderers in the UI layer, executors in a
 *      server-only registry.
 *
 * Node definition modules are not re-exported: they register themselves on
 * import, and a barrel that names them would turn "add a node" back into a
 * two-file change.
 */

export {
  AUTHORABLE_PORT_TYPES,
  PORT_TYPE_IDS,
  PORT_TYPES,
  acceptedMimePrefixes,
  isAssignable,
  isPortTypeId,
  portColor,
  portType,
  resolveAssignableType,
  type PortTypeId,
  type PortTypeSpec,
  type PortValueShape,
} from "./port-types"

export {
  defaultControlFor,
  isInertControl,
  type CodeControl,
  type ColorControl,
  type ControlDescriptor,
  type ControlKind,
  type ControlOption,
  type CustomControl,
  type NumberControl,
  type RemoteSelectControl,
  type SelectControl,
  type SliderControl,
  type SwitchControl,
  type TagsControl,
  type TextAreaControl,
  type TextControl,
  type UploadControl,
} from "./controls"

export {
  colorOf,
  input,
  isAssetRef,
  isInputPort,
  isOutputPort,
  output,
  sortPorts,
  validatePortValue,
  type AssetRef,
  type FanOutMode,
  type InputPort,
  type JsonValue,
  type OutputPort,
  type Port,
  type PortArity,
  type PortDirection,
  type PortGroup,
  type PortId,
  type PortIssue,
  type PortValidation,
  type PortValue,
  type ScalarPortValue,
} from "./ports"

export {
  OPEN_SLOT_PORT_ID,
  allowedTypesFor,
  canAddPort,
  createDynamicPort,
  materializeDynamicPorts,
  maxPortsFor,
  nextDynamicPortId,
  normalizePortLabel,
  type AutoGrowPolicy,
  type DynamicPortInstance,
  type DynamicPortPolicy,
  type TemplatePolicy,
  type UserTypedPolicy,
} from "./dynamic-ports"

export {
  NODE_DOMAINS,
  NODE_DOMAIN_IDS,
  OTHER_SECTION_ID,
  PALETTE_GROUPS,
  PALETTE_SECTIONS,
  findPaletteGroup,
  findPaletteSection,
  handlePolicyFor,
  type HandlePolicy,
  type NodeBehavior,
  type NodeDomainId,
  type NodeDomainSpec,
  type NodeStatus,
  type PaletteGroup,
  type PaletteGroupId,
  type PaletteSection,
} from "./taxonomy"

export {
  IDLE_RUN_STATUS,
  NODE_RUN_STATES,
  NODE_RUN_STATE_SPECS,
  canTransition,
  isRunning,
  type NodeRunState,
  type NodeRunStateSpec,
  type NodeRunStatus,
} from "./run-state"

export {
  planFanOut,
  type ConcurrencyScope,
  type ConcurrencySpec,
  type ExecutionContract,
  type ExecutionRuntime,
  type FanOutPlan,
  type NodeExecutionInput,
  type NodeExecutionOutput,
  type NodeExecutor,
  type PricingSpec,
  type RetrySpec,
} from "./execution"

export {
  NodeDefinitionError,
  defineNode,
  executionForVariant,
  findVariant,
  portsForVariant,
  type InputPortOverride,
  type NodeDefinition,
  type NodeDefinitionInput,
  type NodeTypeId,
  type NodeVariant,
  type NodeVariantSet,
  type OutputPortOverride,
  type PortPatch,
} from "./definition"

export {
  collectExecutionValues,
  createNodeInstance,
  needsMigration,
  resolveNode,
  type NodeInstanceData,
  type PortBinding,
  type ResolutionContext,
  type ResolvedInputPort,
  type ResolvedNode,
  type ResolvedOutputPort,
} from "./instance"

export {
  handleIdFor,
  isOpenSlot,
  matchPortTypes,
  topologicalOrder,
  validateConnection,
  wiredInputsOf,
  wouldCreateCycle,
  type ConnectionAttempt,
  type ConnectionRejectionCode,
  type ConnectionVerdict,
  type EdgeLike,
} from "./connection"

export {
  NodeRegistry,
  NodeRegistryError,
  nodeRegistry,
  paletteEntriesFor,
  variantOf,
  type ListFilter,
  type PaletteEntry,
  type PaletteGroupView,
  type PaletteSectionView,
} from "./registry"
