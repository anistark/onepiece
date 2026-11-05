import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { registry } from './registry'
import { Footer } from './Footer'
import { InfoPanel } from './InfoPanel'
import { islandInfo } from './islandInfo'
import {
  clearPrompt,
  clearVoyage,
  followPrompt,
  getBridge,
  getPrompt,
  getTransfer,
  getVoyage,
  requestHelm,
  requestTransfer,
  subscribe,
} from './voyage/store'
import { parseWorld, type WorldData, type WorldNode, WorldRenderer } from '@runek/core'
import { WorldEditor } from '@runek/core/editor'

const START_WORLD = '/dawn-island.world.json'
// Worlds where the player is at the helm (sail controls), not on foot.
const SEA_WORLDS = new Set(['/east-blue.world.json'])
// How long the screen stays black between worlds (matches the .voyage-fade CSS transition).
const FADE_MS = 450
// The ship's compass HUD (vendored Runek component), injected into every rendered world —
// never into the world data itself, so the editor and serialized JSON stay clean, and the
// dial vanishes in edit mode (the editor renders the un-injected data). North defaults to +Z,
// matching how the islands are authored (decisions #10).
const COMPASS: WorldNode = {
  type: 'Compass',
  id: '__compass',
  props: { corner: 'bottom-left', inset: [16, 48] },
}

export function App() {
  const [worldFile, setWorldFile] = useState(START_WORLD)
  const [world, setWorld] = useState<WorldData | null>(null)
  const [editing, setEditing] = useState(false)
  const [showInfo, setShowInfo] = useState(false)
  const [fading, setFading] = useState(false)
  const info = islandInfo[worldFile]
  const sailMode = SEA_WORLDS.has(worldFile)

  // An in-world `TravelZone` (a separate React root, past the Canvas) publishes the pending voyage
  // and the contextual action prompt through the voyage store; the app shell reads them here.
  const pending = useSyncExternalStore(subscribe, getVoyage)
  const prompt = useSyncExternalStore(subscribe, getPrompt)
  const transfer = useSyncExternalStore(subscribe, getTransfer)
  const bridge = useSyncExternalStore(subscribe, getBridge)

  // On foot you act near a boat ('board'); at the helm you act at a port ('ashore').
  const actionable =
    prompt != null && (sailMode ? prompt.kind === 'ashore' : prompt.kind === 'board')
  const canAct = actionable && !editing && !showInfo && !fading
  // Changing vessels has its own key: you can be at a port and alongside at the same time.
  const canBoard = sailMode && transfer != null && !editing && !showInfo && !fading
  const canHelm = sailMode && bridge?.helm != null && !editing && !showInfo && !fading

  useEffect(() => {
    if (!pending) return
    if (pending === worldFile) {
      clearVoyage()
      return
    }
    setFading(true)
    const timer = setTimeout(() => {
      setEditing(false)
      setShowInfo(false)
      clearPrompt() // drop any stale action from the world we're leaving
      setWorldFile(pending) // triggers the load effect below; fade clears once it lands
      clearVoyage()
    }, FADE_MS)
    return () => clearTimeout(timer)
  }, [pending, worldFile])

  useEffect(() => {
    let cancelled = false
    // no-store: the world files change constantly while building; never serve a stale cache.
    fetch(worldFile, { cache: 'no-store' })
      .then((res) => res.text())
      .then((text) => {
        if (cancelled) return
        setWorld(parseWorld(text))
        setFading(false) // new world is mounted — lift the fade
      })
      .catch((error) => console.error('[onepiece] failed to load world:', error))
    return () => {
      cancelled = true
    }
  }, [worldFile])

  // Press E to take the current action (board / go ashore), B to change vessels at sea and H to
  // take or let go of the wheel, mirroring the on-screen buttons.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.code === 'KeyE' && canAct && prompt) followPrompt(prompt)
      if (e.code === 'KeyB' && canBoard) requestTransfer()
      if (e.code === 'KeyH' && canHelm) requestHelm()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [canAct, canBoard, canHelm, prompt])

  const renderWorld = useMemo<WorldData | null>(
    () => world && { ...world, nodes: [...world.nodes, COMPASS] },
    [world],
  )

  if (!world || !renderWorld) return null

  const act = () => {
    if (canAct && prompt) followPrompt(prompt)
  }

  return (
    <>
      {/* Remount per world: a clean Canvas + Physics for each island, no stale bodies/camera. */}
      {editing ? (
        <WorldEditor key={worldFile} data={world} registry={registry} onChange={setWorld} lights={false} />
      ) : (
        <WorldRenderer key={worldFile} data={renderWorld} registry={registry} lights={false} />
      )}

      {info && !editing && !showInfo && (
        <button type="button" className="about-toggle" onClick={() => setShowInfo(true)}>
          ⓘ {info.title}
        </button>
      )}
      {info && showInfo && <InfoPanel info={info} onClose={() => setShowInfo(false)} />}

      <button type="button" className="mode-toggle" onClick={() => setEditing((on) => !on)}>
        {editing ? '▶ Walk' : '✎ Edit'}
      </button>

      {/* Contextual action: board a boat on foot; at the helm, go ashore (enabled only at a port). */}
      {!editing && !showInfo && !fading && !sailMode && prompt?.kind === 'board' && (
        <button type="button" className="action-prompt" onClick={act}>
          ⛵ {prompt.label} <kbd>E</kbd>
        </button>
      )}
      {!editing && !showInfo && !fading && sailMode && (
        <button type="button" className="action-prompt" onClick={act} disabled={!canAct}>
          ⚓ Go ashore <kbd>E</kbd>
        </button>
      )}

      {canBoard && (
        <button
          type="button"
          className={`action-prompt board${canHelm ? ' stacked' : ''}`}
          onClick={requestTransfer}
        >
          ⛵ {transfer} <kbd>B</kbd>
        </button>
      )}
      {canHelm && (
        <button type="button" className="action-prompt board" onClick={requestHelm}>
          ☸ {bridge?.helm} <kbd>H</kbd>
        </button>
      )}

      {!editing && !showInfo && (
        <p className="hint">
          {bridge?.station === 'wheel' ? (
            <>
              <b>A D</b> turn the wheel · <b>W S</b> trim the sails ·{' '}
              {bridge.sail < 0 ? 'backing' : 'sails'} <b>{Math.abs(bridge.sail)}%</b> ·{' '}
              <b>←→↑↓</b> look
            </>
          ) : bridge?.station === 'deck' ? (
            <>
              <b>WASD</b> walk · <b>←→</b> turn · <b>↑↓</b> look · <b>Shift</b> run ·{' '}
              <b>Space</b> jump, or climb a ledge · the wheel is on the quarterdeck
            </>
          ) : bridge?.station === 'water' ? (
            <>
              <b>WASD</b> swim · <b>←→</b> turn · <b>↑↓</b> look · <b>Shift</b> faster · reach a
              vessel to <b>board</b>
            </>
          ) : sailMode ? (
            <>
              <b>WASD</b> to steer · come alongside to <b>board</b> · sail to a port and{' '}
              <b>go ashore</b>
            </>
          ) : (
            <>
              <b>WASD</b> move · <b>←→</b> turn · <b>↑↓</b> look · <b>Shift</b> run · <b>Space</b> jump · board a boat
            </>
          )}
        </p>
      )}

      <Footer />

      <div className={`voyage-fade${fading ? ' on' : ''}`} aria-hidden="true" />
    </>
  )
}
