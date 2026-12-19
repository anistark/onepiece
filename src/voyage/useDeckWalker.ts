import { useThree } from '@react-three/fiber'
import { type RapierCollider, type RapierRigidBody, useRapier } from '@react-three/rapier'
import { useEffect, useRef } from 'react'
import type { SailorInput } from './useSailorInput'

export type V3 = [number, number, number]

/** Where the ship's colliders live, unmoving, whatever she does on the water. A fixed body stays
 *  where it mounted while its meshes follow their parent, so she mounts here and sails away: her
 *  hull, decks, stairs and cabins stay behind as a still copy to walk. Every position in this
 *  module is in her own frame (bow at +Z, origin on the waterline at midships), so a deck that's
 *  doing 22 knots and turning hard is, to the walker, a floor that never moves. */
export const DECK_SPACE: V3 = [2000, 0, 2000]

/** Half the straight part of the capsule, and its radius, in units. */
export const CAPSULE: [number, number] = [0.45, 0.3]
/** Capsule centre above the floor it stands on. */
export const STANDING = CAPSULE[0] + CAPSULE[1]

const WALK = 3.2
const RUN = 6
const JUMP = 4.6
const GRAVITY = 12
const TURN = 1.8
const LOOK = 1.2
const DRAG = 0.005
const PITCH: [number, number] = [-1.2, 0.8]
const EYE = 0.55
const LENS = 0.22
// Climbing: the shortest ledge worth pulling up onto, and the tallest. Her decks are 2.2 apart, so
// a limit under that can't reach up through one.
const CLIMB_MIN = 0.45
const CLIMB_MAX = 2
const CLIMB_TIME = 0.55
const CLIMB_REACH = [0.35, 0.6, 0.95, 1.3]
/** Below this she's not under you any more: you've gone over the side. */
const WATERLINE = 0.3
const STILL = { x: 0, y: 0, z: 0, w: 1 }

export interface Walker {
  x: number
  y: number
  z: number
  /** The way the camera faces, and the way the figure faces. */
  yaw: number
  pitch: number
  facing: number
  fall: number
  grounded: boolean
}

const angle = (a: number) => Math.atan2(Math.sin(a), Math.cos(a))

/**
 * Someone on foot aboard: a kinematic capsule on rapier's character controller, so stairs, sills
 * and walls all behave, with the same keys as the islands (WASD move, arrows or a drag to look,
 * Shift run, Space jump). Space at a ledge climbs it instead, up rails, cannons and the wheel
 * housing, and out onto the ram's head. On a touch screen the stick walks and a drag looks. The camera boom shortens against whatever's behind you,
 * which matters below decks, where a third-person camera would otherwise sit inside a bulkhead.
 */
export function useDeckWalker(start: V3) {
  const { world, rapier } = useRapier()
  const canvas = useThree((s) => s.gl.domElement)
  const body = useRef<RapierRigidBody>(null)
  const capsule = useRef<RapierCollider>(null)
  const state = useRef<Walker>({
    x: start[0],
    y: start[1],
    z: start[2],
    yaw: 0,
    pitch: -0.08,
    facing: 0,
    fall: 0,
    grounded: false,
  })
  const controller = useRef<ReturnType<typeof world.createCharacterController>>(null)
  const lens = useRef(new rapier.Ball(LENS))
  const room = useRef(new rapier.Capsule(CAPSULE[0], CAPSULE[1] - 0.04))
  const climb = useRef<{ from: V3; to: V3; t: number } | null>(null)
  const jumping = useRef(false)

  useEffect(() => {
    const c = world.createCharacterController(0.02)
    c.setUp({ x: 0, y: 1, z: 0 })
    c.enableAutostep(0.3, 0.15, false)
    c.enableSnapToGround(0.25)
    c.setMaxSlopeClimbAngle((50 * Math.PI) / 180)
    controller.current = c
    return () => {
      controller.current = null
      world.removeCharacterController(c)
    }
  }, [world])

  useEffect(() => {
    // One pointer looks at a time, so the thumb on the stick doesn't turn the view as well.
    let drag: { id: number; x: number; y: number } | null = null
    const down = (e: PointerEvent) => {
      drag ??= { id: e.pointerId, x: e.clientX, y: e.clientY }
    }
    const up = (e: PointerEvent) => {
      if (drag?.id === e.pointerId) drag = null
    }
    const move = (e: PointerEvent) => {
      if (drag?.id !== e.pointerId) return
      const s = state.current
      s.yaw -= (e.clientX - drag.x) * DRAG
      s.pitch = Math.min(PITCH[1], Math.max(PITCH[0], s.pitch - (e.clientY - drag.y) * DRAG))
      drag.x = e.clientX
      drag.y = e.clientY
    }
    canvas.addEventListener('pointerdown', down)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointercancel', up)
    window.addEventListener('pointermove', move)
    return () => {
      canvas.removeEventListener('pointerdown', down)
      window.removeEventListener('pointerup', up)
      window.removeEventListener('pointercancel', up)
      window.removeEventListener('pointermove', move)
    }
  }, [canvas])

  /** Stand somewhere, facing along `yaw`. */
  const place = ([x, y, z]: V3, yaw: number) => {
    const s = state.current
    Object.assign(s, { x, y, z, yaw, facing: yaw, fall: 0 })
    body.current?.setNextKinematicTranslation({
      x: x + DECK_SPACE[0],
      y: y + DECK_SPACE[1],
      z: z + DECK_SPACE[2],
    })
  }

  /** Arrow keys turn the view; a drag does the same, from the pointer handlers above. */
  const look = ({ keys }: SailorInput, delta: number) => {
    const s = state.current
    s.yaw += ((keys.turnLeft ? 1 : 0) - (keys.turnRight ? 1 : 0)) * TURN * delta
    const tilt = ((keys.lookUp ? 1 : 0) - (keys.lookDown ? 1 : 0)) * LOOK * delta
    s.pitch = Math.min(PITCH[1], Math.max(PITCH[0], s.pitch + tilt))
  }

  /** The top of something climbable just ahead, and a clear spot to stand on it, if there is
   *  one. Felt for from above, so it finds rails and ledges rather than walls. */
  const ledge = (dx: number, dz: number): V3 | null => {
    const s = state.current
    const feet = s.y - STANDING
    const drop = CLIMB_MAX + 0.3
    for (const reach of CLIMB_REACH) {
      const x = s.x + dx * reach
      const z = s.z + dz * reach
      const hit = world.castShape(
        { x: x + DECK_SPACE[0], y: feet + drop + DECK_SPACE[1], z: z + DECK_SPACE[2] },
        STILL,
        { x: 0, y: -1, z: 0 },
        lens.current,
        0,
        drop,
        true,
        rapier.QueryFilterFlags.EXCLUDE_SENSORS,
        undefined,
        undefined,
        body.current ?? undefined,
      )
      if (!hit || hit.time_of_impact < 0.02) continue
      const top = feet + drop - hit.time_of_impact - LENS
      if (top - feet < CLIMB_MIN || top - feet > CLIMB_MAX) continue
      const y = top + STANDING + 0.03
      const blocked = world.intersectionWithShape(
        { x: x + DECK_SPACE[0], y: y + DECK_SPACE[1], z: z + DECK_SPACE[2] },
        STILL,
        room.current,
        rapier.QueryFilterFlags.EXCLUDE_SENSORS,
        undefined,
        undefined,
        body.current ?? undefined,
      )
      if (!blocked) return [x, y, z]
    }
    return null
  }

  /** Move for one frame. True once they've gone over the side and reached the water. */
  const walk = ({ ahead, left, run, keys }: SailorInput, delta: number) => {
    const s = state.current
    const c = controller.current
    const collider = capsule.current
    const rb = body.current
    if (!c || !collider || !rb) return false

    const up = climb.current
    if (up) {
      // Hands first: up the face, then over the top.
      up.t = Math.min(1, up.t + delta / CLIMB_TIME)
      const rise = Math.min(1, up.t / 0.7)
      const over = Math.max(0, (up.t - 0.55) / 0.45)
      s.x = up.from[0] + (up.to[0] - up.from[0]) * over
      s.y = up.from[1] + (up.to[1] - up.from[1]) * rise
      s.z = up.from[2] + (up.to[2] - up.from[2]) * over
      rb.setNextKinematicTranslation({
        x: s.x + DECK_SPACE[0],
        y: s.y + DECK_SPACE[1],
        z: s.z + DECK_SPACE[2],
      })
      if (up.t >= 1) {
        climb.current = null
        s.fall = 0
      }
      return false
    }

    // Along the view: forward is (sin yaw, cos yaw), and left of that is (cos yaw, -sin yaw).
    const sin = Math.sin(s.yaw)
    const cos = Math.cos(s.yaw)
    let mx = sin * ahead + cos * left
    let mz = cos * ahead - sin * left
    const length = Math.hypot(mx, mz)
    if (length > 0) {
      const speed = ((run ? RUN : WALK) * Math.min(1, length)) / length
      mx *= speed
      mz *= speed
      s.facing += angle(Math.atan2(mx, mz) - s.facing) * Math.min(1, delta * 12)
    }

    const pressed = keys.jump && !jumping.current
    jumping.current = !!keys.jump
    if (pressed && s.grounded) {
      // Facing has already turned toward the way they're moving.
      const dx = Math.sin(s.facing)
      const dz = Math.cos(s.facing)
      const spot = ledge(dx, dz)
      if (spot) {
        climb.current = { from: [s.x, s.y, s.z], to: spot, t: 0 }
        return false
      }
      s.fall = JUMP
    }
    s.fall -= GRAVITY * delta

    c.computeColliderMovement(
      collider,
      { x: mx * delta, y: s.fall * delta, z: mz * delta },
      rapier.QueryFilterFlags.EXCLUDE_SENSORS,
    )
    const moved = c.computedMovement()
    s.x += moved.x
    s.y += moved.y
    s.z += moved.z
    s.grounded = c.computedGrounded()
    if (s.grounded && s.fall < 0) s.fall = 0

    rb.setNextKinematicTranslation({
      x: s.x + DECK_SPACE[0],
      y: s.y + DECK_SPACE[1],
      z: s.z + DECK_SPACE[2],
    })
    return s.y < WATERLINE
  }

  /** The camera behind the walker, pulled in short of anything solid, and `shoulder` to their
   *  right so they don't stand in the way of the view. All in her frame. */
  const boom = (length: number, shoulder = 0) => {
    const s = state.current
    const cp = Math.cos(s.pitch)
    const fx = Math.sin(s.yaw) * cp
    const fy = Math.sin(s.pitch)
    const fz = Math.cos(s.yaw) * cp
    const head: V3 = [
      s.x - Math.cos(s.yaw) * shoulder,
      s.y + EYE,
      s.z + Math.sin(s.yaw) * shoulder,
    ]
    // Swept as a ball, not a ray: a ray slips between the treads of an open stair and leaves the
    // camera looking through them.
    const hit = world.castShape(
      { x: head[0] + DECK_SPACE[0], y: head[1] + DECK_SPACE[1], z: head[2] + DECK_SPACE[2] },
      { x: 0, y: 0, z: 0, w: 1 },
      { x: -fx, y: -fy, z: -fz },
      lens.current,
      0,
      length,
      true,
      rapier.QueryFilterFlags.EXCLUDE_SENSORS,
      undefined,
      undefined,
      body.current ?? undefined,
    )
    const reach = hit ? Math.max(0.1, hit.time_of_impact) : length
    return {
      reach,
      cam: [head[0] - fx * reach, head[1] - fy * reach, head[2] - fz * reach] as V3,
      aim: [head[0] + fx * 12, head[1] + fy * 12, head[2] + fz * 12] as V3,
    }
  }

  return { body, capsule, state, place, look, walk, boom }
}
