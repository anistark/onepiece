// The voyage store: a module-level singleton that bridges the in-world scene and the app shell.
//
// `WorldRenderer` owns its own `<Canvas>`, which React renders with a separate reconciler — so
// React context does not reach `App.tsx` from an in-world component. A plain module singleton is
// shared across both React roots, so an in-world `TravelZone` can publish here and `App.tsx`
// (subscribed via `useSyncExternalStore`) hears it. It carries the pending voyage (a world swap
// in flight), the current contextual action prompt (board a boat / go ashore), the offer to
// change vessels at sea, your station aboard, where the fleet was left while you're ashore, and
// whether the touch controls are up.

type Listener = () => void

const listeners = new Set<Listener>()
function emit() {
  for (const fn of listeners) fn()
}

/** Subscribe to any store change; returns an unsubscribe fn. Shaped for `useSyncExternalStore`. */
export function subscribe(fn: Listener): () => void {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

// --- voyage: a world swap in flight ----------------------------------------

let pending: string | null = null

/**
 * Request travel to a world file (e.g. `/east-blue.world.json`). Ignored while a voyage is
 * already pending, so a re-entrant trigger can never queue more than one swap.
 */
export function requestVoyage(to: string) {
  if (pending) return
  pending = to
  emit()
}

/** Clear the pending voyage once the app has consumed it. */
export function clearVoyage() {
  if (pending === null) return
  pending = null
  emit()
}

/** The pending destination world file, or `null`. */
export function getVoyage(): string | null {
  return pending
}

// --- prompt: the contextual action the player can take right now ------------

/** A boat to board ('board') or a port to step ashore at ('ashore'). */
export type PromptKind = 'board' | 'ashore'

export interface Prompt {
  /** Button caption, e.g. "Set sail" or "Go ashore". */
  label: string
  /** World file the action travels to. */
  to: string
  kind: PromptKind
  /** Arrive on the ship's deck, rather than on whichever vessel you were last on. */
  aboard?: boolean
}

let prompt: Prompt | null = null

/** A `TravelZone` the player/boat is inside publishes its action. Stable identity when unchanged. */
export function setPrompt(next: Prompt) {
  if (
    prompt &&
    prompt.label === next.label &&
    prompt.to === next.to &&
    prompt.kind === next.kind &&
    prompt.aboard === next.aboard
  ) {
    return
  }
  prompt = next
  emit()
}

/**
 * Clear the prompt on leaving a zone. Pass the zone's `to` so a zone you've left can't clear a
 * prompt set by a different zone you're still inside; omit it to force-clear (e.g. on voyage).
 */
export function clearPrompt(to?: string) {
  if (prompt === null) return
  if (to !== undefined && prompt.to !== to) return
  prompt = null
  emit()
}

/** The current contextual action, or `null`. */
export function getPrompt(): Prompt | null {
  return prompt
}

let boardingOnArrival = false

/** Take a prompt: travel, and remember if it was to come aboard the ship. */
export function followPrompt(next: Prompt) {
  boardingOnArrival = !!next.aboard
  requestVoyage(next.to)
}

/** Read and clear whether this arrival is straight onto the ship's deck. */
export function takeBoarding(): boolean {
  const boarding = boardingOnArrival
  boardingOnArrival = false
  return boarding
}

// --- transfer: changing vessels at sea --------------------------------------

let transfer: string | null = null
let transferRequested = false

/** `Helm` publishes the caption while the two vessels are alongside, `null` once they aren't. */
export function setTransfer(label: string | null) {
  if (transfer === label) return
  transfer = label
  emit()
}

/** The offered change of vessel, e.g. "Board the ship", or `null`. */
export function getTransfer(): string | null {
  return transfer
}

/** The player took the offer; `Helm` picks it up on its next frame. */
export function requestTransfer() {
  if (transfer) transferRequested = true
}

/** Read and clear a pending request. */
export function takeTransfer(): boolean {
  const requested = transferRequested
  transferRequested = false
  return requested
}

// --- bridge: where you are on the ship, and what you can do from there -------

/** In the boat, on the ship's deck, at her wheel, or in the water. */
export type Station = 'boat' | 'deck' | 'wheel' | 'water'

export interface Bridge {
  station: Station
  /** The helm action on offer, e.g. "Take the helm", or `null`. */
  helm: string | null
  /** How her sails are trimmed, as a percentage. */
  sail: number
}

let bridge: Bridge | null = null
let helmRequested = false

/** `Helm` publishes this every frame; it only emits when something the shell shows has changed. */
export function setBridge(next: Bridge | null) {
  if (
    bridge?.station === next?.station &&
    bridge?.helm === next?.helm &&
    bridge?.sail === next?.sail
  ) {
    return
  }
  bridge = next
  emit()
}

/** The ship's state as the app shell shows it, or `null` away from the sea. */
export function getBridge(): Bridge | null {
  return bridge
}

/** The player took or let go of the wheel; `Helm` picks it up on its next frame. */
export function requestHelm() {
  helmRequested = true
}

/** Read and clear a pending request. */
export function takeHelm(): boolean {
  const requested = helmRequested
  helmRequested = false
  return requested
}

// --- touch: whether Runek's on-screen controls are up ------------------------

/** A phone or tablet: laid out for touch before the first one, which is what brings the controls up. */
const TOUCH_FIRST = window.matchMedia('(pointer: coarse)').matches

let touch = TOUCH_FIRST

/** `Hud` publishes this; the shell moves what it draws out from under the thumbs. */
export function setTouch(shown: boolean) {
  const next = shown || TOUCH_FIRST
  if (touch === next) return
  touch = next
  emit()
}

/** Whether to lay out for the touch controls. */
export function getTouch(): boolean {
  return touch
}

// --- fleet: where the vessels were left ---------------------------------------

export type VesselKey = 'boat' | 'ship'

export interface Pose {
  x: number
  z: number
  yaw: number
}

export interface Fleet {
  active: VesselKey
  boat: Pose
  ship: Pose
}

let fleet: Fleet | null = null

/** Remember the vessels when the sea unmounts, so a port visit doesn't reset them. */
export function saveFleet(next: Fleet) {
  fleet = next
}

/** The fleet as it was left, or `null` before the first voyage. */
export function getFleet(): Fleet | null {
  return fleet
}
