import { useKeyboardControls } from '@react-three/drei'
import { type TouchStick, useTouchButton, useTouchStick } from '@runek/core'
import { useMemo, useSyncExternalStore } from 'react'
import { getBridge, subscribe } from './store'

type Keys = Record<string, boolean>

/** What whoever is sailing, walking or swimming asks for this frame, from keys or a thumb. */
export interface SailorInput {
  /** Ahead and to the left, each -1..1. Keys give whole steps, the stick anything between. */
  ahead: number
  left: number
  run: boolean
  keys: Keys
}

/** A push this far off an axis still counts as straight along it, so a thumb turning the ship's
 *  wheel doesn't trim her sails as well. */
const STRAIGHT = 0.35

const clamp = (v: number) => Math.min(1, Math.max(-1, v))

/** A push along one axis, with the slack around it taken out. */
export const along = (v: number) =>
  Math.abs(v) < STRAIGHT ? 0 : (Math.sign(v) * (Math.abs(v) - STRAIGHT)) / (1 - STRAIGHT)

/** Keys and stick together. Runek's `Player` reads the stick for itself; there is no `Player` at
 *  sea, so `Helm` reads it through this. */
export function sailorInput(keys: Keys, stick: TouchStick | null): SailorInput {
  return {
    ahead: clamp((keys.forward ? 1 : 0) - (keys.backward ? 1 : 0) + (stick?.y ?? 0)),
    left: clamp((keys.leftward ? 1 : 0) - (keys.rightward ? 1 : 0) - (stick?.x ?? 0)),
    run: !!keys.run || !!stick?.run,
    keys,
  }
}

/** Reads the sailor's input, and puts the stick on a touch screen, with a jump button on deck. */
export function useSailorInput(): () => SailorInput {
  const [, getKeys] = useKeyboardControls()
  const stick = useTouchStick()
  const onDeck = useSyncExternalStore(subscribe, () => getBridge()?.station === 'deck')
  useTouchButton('jump', { label: 'Jump or climb', icon: 'jump' }, onDeck)
  return useMemo(() => () => sailorInput(getKeys() as Keys, stick), [getKeys, stick])
}
