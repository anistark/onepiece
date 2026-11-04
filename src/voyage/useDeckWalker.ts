import { useThree } from '@react-three/fiber'
import { type RapierCollider, type RapierRigidBody, useRapier } from '@react-three/rapier'
import { useEffect, useRef } from 'react'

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

type Keys = Record<string, boolean>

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
 * Shift run, Space jump). The camera boom shortens against whatever's behind you, which matters
 * below decks, where a third-person camera would otherwise sit inside a bulkhead.
 */
export function useDeckWalker(start: V3, overboard: V3) {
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
    let dragging = false
    const down = () => {
      dragging = true
    }
    const up = () => {
      dragging = false
    }
    const move = (e: PointerEvent) => {
      if (!dragging) return
      const s = state.current
      s.yaw -= e.movementX * DRAG
      s.pitch = Math.min(PITCH[1], Math.max(PITCH[0], s.pitch - e.movementY * DRAG))
    }
    canvas.addEventListener('pointerdown', down)
    window.addEventListener('pointerup', up)
    window.addEventListener('pointermove', move)
    return () => {
      canvas.removeEventListener('pointerdown', down)
      window.removeEventListener('pointerup', up)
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
  const look = (keys: Keys, delta: number) => {
    const s = state.current
    s.yaw += ((keys.turnLeft ? 1 : 0) - (keys.turnRight ? 1 : 0)) * TURN * delta
    const tilt = ((keys.lookUp ? 1 : 0) - (keys.lookDown ? 1 : 0)) * LOOK * delta
    s.pitch = Math.min(PITCH[1], Math.max(PITCH[0], s.pitch + tilt))
  }

  const walk = (keys: Keys, delta: number) => {
    const s = state.current
    const c = controller.current
    const collider = capsule.current
    const rb = body.current
    if (!c || !collider || !rb) return

    // Along the view: forward is (sin yaw, cos yaw), and left of that is (cos yaw, -sin yaw).
    const ahead = (keys.forward ? 1 : 0) - (keys.backward ? 1 : 0)
    const left = (keys.leftward ? 1 : 0) - (keys.rightward ? 1 : 0)
    const sin = Math.sin(s.yaw)
    const cos = Math.cos(s.yaw)
    let mx = sin * ahead + cos * left
    let mz = cos * ahead - sin * left
    const length = Math.hypot(mx, mz)
    if (length > 0) {
      const speed = (keys.run ? RUN : WALK) / length
      mx *= speed
      mz *= speed
      s.facing += angle(Math.atan2(mx, mz) - s.facing) * Math.min(1, delta * 12)
    }

    if (keys.jump && s.grounded) s.fall = JUMP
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

    // Over the rail there's no sea out here to land in, so haul them back aboard.
    if (s.y < 0) {
      place(overboard, s.yaw)
      return
    }
    rb.setNextKinematicTranslation({
      x: s.x + DECK_SPACE[0],
      y: s.y + DECK_SPACE[1],
      z: s.z + DECK_SPACE[2],
    })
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
