import type { ReactNode } from 'react'
import type { Bridge } from './voyage/store'

export interface HintProps {
  /** Runek's touch controls are up, so there are no keys to name. */
  touch: boolean
  /** At sea, where the controls belong to `Helm` rather than the `Player`. */
  sailMode: boolean
  bridge: Bridge | null
}

/** What the controls do from where you are: the keys, or the stick on a touch screen. */
export function Hint({ touch, sailMode, bridge }: HintProps) {
  const station = sailMode ? (bridge?.station ?? 'boat') : 'island'
  const trim = bridge && (
    <>
      {bridge.sail < 0 ? 'backing' : 'sails'} <b>{Math.abs(bridge.sail)}%</b>
    </>
  )
  return <p className="hint">{(touch ? TOUCH : KEYS)[station](trim)}</p>
}

type Station = Bridge['station'] | 'island'
type Lines = Record<Station, (trim: ReactNode) => ReactNode>

const KEYS: Lines = {
  wheel: (trim) => (
    <>
      <b>A D</b> turn the wheel · <b>W S</b> trim the sails · {trim} · <b>←→↑↓</b> look
    </>
  ),
  deck: () => (
    <>
      <b>WASD</b> walk · <b>←→</b> turn · <b>↑↓</b> look · <b>Shift</b> run · <b>Space</b> jump, or
      climb a ledge · the wheel is on the quarterdeck
    </>
  ),
  water: () => (
    <>
      <b>WASD</b> swim · <b>←→</b> turn · <b>↑↓</b> look · <b>Shift</b> faster · reach a vessel to{' '}
      <b>board</b>
    </>
  ),
  boat: () => (
    <>
      <b>WASD</b> to steer · come alongside to <b>board</b> · sail to a port and <b>go ashore</b>
    </>
  ),
  island: () => (
    <>
      <b>WASD</b> move · <b>←→</b> turn · <b>↑↓</b> look · <b>Shift</b> run · <b>Space</b> jump ·
      board a boat
    </>
  ),
}

const TOUCH: Lines = {
  wheel: (trim) => (
    <>
      <b>Stick</b> sideways turns the wheel, up and down trims the sails · {trim}
    </>
  ),
  deck: () => (
    <>
      <b>Stick</b> to walk, drag to look · the wheel is on the quarterdeck
    </>
  ),
  water: () => (
    <>
      <b>Stick</b> to swim, drag to look · reach a vessel to <b>board</b>
    </>
  ),
  boat: () => (
    <>
      <b>Stick</b> to steer · come alongside to <b>board</b>, or sail to a port
    </>
  ),
  island: () => (
    <>
      <b>Stick</b> to walk, drag to look · board a boat
    </>
  ),
}
