// The app's heads-up display in the world: the vendored compass, moved to the top of the screen
// while Runek's touch controls are up, since the thumb stick lives in its usual corner. It also
// tells the app shell about them, which is outside the canvas and lays itself out to match.
import { useTouchShown } from '@runek/core'
import { useEffect, useSyncExternalStore } from 'react'
import { Compass } from './runek/Compass'
import { getTouch, setTouch, subscribe } from './voyage/store'

export function Hud() {
  const shown = useTouchShown()
  useEffect(() => {
    setTouch(shown)
    return () => setTouch(false)
  }, [shown])
  const touch = useSyncExternalStore(subscribe, getTouch)
  return touch ? (
    <Compass corner="top-left" inset={[16, 60]} />
  ) : (
    <Compass corner="bottom-left" inset={[16, 48]} />
  )
}
