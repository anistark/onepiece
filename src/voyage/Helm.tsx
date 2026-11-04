import { useKeyboardControls } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import {
  CuboidCollider,
  type RapierCollider,
  type RapierRigidBody,
  RigidBody,
} from '@react-three/rapier'
import { Dynamic, useGround, useWorld, type WorldComponentProps } from '@runek/core'
import { useEffect, useRef, useState } from 'react'
import { Euler, type Group, Quaternion, Vector3 } from 'three'
import { GoingMerry } from '../GoingMerry'
import { Sailboat } from '../runek/Sailboat'
import {
  type Fleet,
  getFleet,
  type Pose,
  saveFleet,
  setTransfer,
  takeTransfer,
  type VesselKey,
} from './store'

export interface HelmProps extends WorldComponentProps {
  /** Where the ship rides at anchor until someone boards her. `position` and `rotation` place
   *  the boat, which is what you start in. */
  shipPosition?: WorldComponentProps['position']
  shipRotation?: WorldComponentProps['rotation']
  /** Rocks and posts standing in open water, as `[x, z, radius]`: anything solid the world's
   *  ground query can't see. Land and docks need no listing. */
  hazards?: [number, number, number][]
}

interface Vessel {
  /** Top speed, in units/second. */
  speed: number
  /** How fast speed closes on the throttle, per second. Low is a heavy hull: slow to get under
   *  way, and it carries its way long after you let go. */
  response: number
  /** Turn rate, in radians/second. */
  turnRate: number
  /** Chase camera: distance astern, height above the waterline, and how high it aims. */
  camDistance: number
  camHeight: number
  lookHeight: number
  /** Half extents of the hull: its waterline for collisions, and the collider that trips
   *  TravelZone sensors. */
  hull: [number, number, number]
  /** How much water it needs under it, in units. */
  draft: number
  /** The prompt offered for boarding this vessel from the other one. */
  board: string
}

const VESSELS: Record<VesselKey, Vessel> = {
  boat: {
    speed: 14,
    response: 1.8,
    turnRate: 1.1,
    camDistance: 11,
    camHeight: 5.5,
    lookHeight: 1.5,
    hull: [1.2, 0.6, 3],
    draft: 0.8,
    board: 'Board the boat',
  },
  ship: {
    speed: 22,
    response: 0.3,
    turnRate: 0.6,
    // High enough to see over the mainsail, which fills the view from dead astern.
    camDistance: 50,
    camHeight: 26,
    lookHeight: 10,
    hull: [4.75, 2, 15],
    draft: 3.6,
    board: 'Board the ship',
  },
}

const BOAT_LENGTH = 6
/** How close the boat must come to the ship's side to change vessels, in units. */
const REACH = 12
/** How much of its speed a hull keeps, going astern, after hitting something solid. */
const REBOUND = 0.2
/** How far the boat keeps its centre from the ship's waterline, in units. */
const FENDER = 2

/** Points round a hull's waterline, close enough that a dock can't slip between two of them. */
const waterline = ([halfBeam, , halfLength]: Vessel['hull'], count: number) =>
  Array.from({ length: count }, (_, i) => {
    const t = (i / count) * Math.PI * 2
    return [Math.sin(t) * halfBeam, Math.cos(t) * halfLength] as const
  })

const PROBES = { boat: waterline(VESSELS.boat.hull, 8), ship: waterline(VESSELS.ship.hull, 32) }

/** A vessel on the water: where it is, and the way it has on. */
type Underway = Pose & { vel: number }

const FORWARD = new Vector3()
const AT = new Vector3()
const DESIRED_CAM = new Vector3()
const LOOK_AT = new Vector3()
const EULER = new Euler(0, 0, 0, 'YXZ')
const QUAT = new Quaternion()

/** Is the boat inside a box round the ship's hull? Measured in the ship's own frame, so it
 *  follows her length and heading rather than a circle that's too tight abeam of her bow. */
function alongside({ boat, ship }: Fleet, unit: number) {
  const { across, along } = toHull(boat.x, boat.z, ship)
  const [halfBeam, , halfLength] = VESSELS.ship.hull
  return (
    Math.abs(across) < (halfBeam + REACH) * unit && Math.abs(along) < (halfLength + REACH) * unit
  )
}

/** A world point in a hull's own frame: `across` the beam, `along` toward the bow. */
function toHull(x: number, z: number, at: Pose) {
  const dx = x - at.x
  const dz = z - at.z
  const sin = Math.sin(at.yaw)
  const cos = Math.cos(at.yaw)
  return { across: dx * cos - dz * sin, along: dx * sin + dz * cos, sin, cos }
}

/** The ship is some thirty times the boat's weight, so when they touch the boat does all the
 *  moving: pushed clear of her waterline, and losing only the way it was driving into her, so a
 *  glancing touch slides along her side. She shoves a parked boat aside the same way. */
function fend({ boat, ship }: { boat: Underway; ship: Pose }, unit: number) {
  const a = (VESSELS.ship.hull[0] + FENDER) * unit
  const b = (VESSELS.ship.hull[2] + FENDER) * unit
  const { across, along, sin, cos } = toHull(boat.x, boat.z, ship)
  const scale = Math.hypot(across / a, along / b)
  if (scale >= 1) return
  const out = Math.max(scale, 0.01)
  boat.x = ship.x + (across * cos + along * sin) / out
  boat.z = ship.z + (along * cos - across * sin) / out
  // The ellipse's outward normal, turned back into world axes.
  const na = across / (a * a)
  const nb = along / (b * b)
  const n = Math.hypot(na, nb) || 1
  const nx = (na * cos + nb * sin) / n
  const nz = (nb * cos - na * sin) / n
  const heading = Math.sign(boat.vel) * (Math.sin(boat.yaw) * nx + Math.cos(boat.yaw) * nz)
  if (heading < 0) boat.vel *= 1 + heading
}

/**
 * The East Blue's two vessels and the controller that sails them: you start in the boat, and the
 * ship rides at anchor until you come alongside and board her. Throttle on forward/back, steer on
 * left/right (the world's default keyboard map), and a chase camera rides astern of whichever one
 * you're on. The other stays where you left it, coasting to a stop if it had way on. Only the
 * vessel at the helm owns the kinematic body, so a ship left at a port can't hold its prompt open.
 * Collisions are worked out here rather than by rapier, since a kinematic body answers to nothing
 * and the ship's stairs and flag leave stale colliders where she was launched: land and docks
 * come from the world's ground query, and the hulls fend off each other. The hulls stay pure
 * procedural props; all the control logic lives here, per the project's traversal layer.
 */
export function Helm({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  seed = 1,
  shipPosition = [0, 0, 0],
  shipRotation = [0, 0, 0],
  hazards = [],
}: HelmProps) {
  const { unit, ground: sea } = useWorld()
  const seabed = useGround()
  const camera = useThree((s) => s.camera)
  const [, getKeys] = useKeyboardControls()

  // Mutated every frame: the sim's state, not React's. Resumes from the last visit to this sea.
  const [fleet] = useState(() => {
    const saved = getFleet()
    const start = (at: typeof position, turn: typeof rotation): Pose => ({
      x: at[0],
      z: at[2],
      yaw: turn[1],
    })
    return {
      active: saved?.active ?? ('boat' as VesselKey),
      boat: { ...(saved?.boat ?? start(position, rotation)), vel: 0 },
      ship: { ...(saved?.ship ?? start(shipPosition, shipRotation)), vel: 0 },
    }
  })

  const body = useRef<RapierRigidBody>(null)
  const hull = useRef<RapierCollider>(null)
  const boat = useRef<Group>(null)
  const ship = useRef<Group>(null)
  const aim = useRef(new Vector3())
  const settle = useRef(1)
  const placed = useRef(false)

  useEffect(
    () => () => {
      saveFleet(fleet)
      setTransfer(null)
    },
    [fleet],
  )

  /** Would this pose touch land, a dock or a hazard? The ground query answers `sea` where there's
   *  no surface at all, which is open water, not a shoal. */
  const aground = (key: VesselKey, at: Pose) => {
    const sin = Math.sin(at.yaw)
    const cos = Math.cos(at.yaw)
    const keel = -VESSELS[key].draft * unit
    for (const [across, along] of PROBES[key]) {
      const x = at.x + (across * cos + along * sin) * unit
      const z = at.z + (along * cos - across * sin) * unit
      const h = seabed(x, z)
      if (h !== sea && h > keel) return true
    }
    const [halfBeam, , halfLength] = VESSELS[key].hull
    return hazards.some(([x, z, radius]) => {
      const local = toHull(x * unit, z * unit, at)
      const a = (halfBeam + radius) * unit
      const b = (halfLength + radius) * unit
      return Math.hypot(local.across / a, local.along / b) < 1
    })
  }

  useFrame((_, dt) => {
    const rb = body.current
    if (!rb) return
    const delta = Math.min(dt, 0.05) // clamp so a stutter can't fling a hull
    const { forward, backward, leftward, rightward } = getKeys()

    const other: VesselKey = fleet.active === 'boat' ? 'ship' : 'boat'
    const near = alongside(fleet, unit)
    setTransfer(near ? VESSELS[other].board : null)
    if (takeTransfer() && near) {
      fleet.active = other
      const [x, y, z] = VESSELS[other].hull
      hull.current?.setHalfExtents({ x: x * unit, y: y * unit, z: z * unit })
      settle.current = 0
    }

    for (const key of ['boat', 'ship'] as const) {
      const v = fleet[key]
      const { speed, response, turnRate } = VESSELS[key]
      const helm = key === fleet.active

      // A move is only refused if it goes from clear to blocked, so a hull shoved onto something
      // can always work its way off again.
      const blocked = (next: Pose) => aground(key, next) && !aground(key, v)

      // Steer (bow at local +Z, so heading = (sin yaw, 0, cos yaw)).
      const turn = helm ? ((leftward ? 1 : 0) - (rightward ? 1 : 0)) * turnRate * delta : 0
      if (turn && !blocked({ ...v, yaw: v.yaw + turn })) v.yaw += turn

      // Throttle toward target speed; reverse is slower, and an empty hull just coasts down.
      const target = !helm ? 0 : forward ? speed : backward ? -speed * 0.4 : 0
      v.vel += (target - v.vel) * Math.min(1, delta * response)
      const next = {
        x: v.x + Math.sin(v.yaw) * v.vel * unit * delta,
        z: v.z + Math.cos(v.yaw) * v.vel * unit * delta,
        yaw: v.yaw,
      }
      if (blocked(next)) {
        v.vel *= -REBOUND
      } else {
        v.x = next.x
        v.z = next.z
      }
    }
    fend(fleet, unit)

    for (const key of ['boat', 'ship'] as const) {
      const v = fleet[key]
      const group = (key === 'boat' ? boat : ship).current
      group?.position.set(v.x, 0, v.z)
      if (group) group.rotation.y = v.yaw
    }

    // Drive the kinematic body with the vessel at the helm.
    const v = fleet[fleet.active]
    const { camDistance, camHeight, lookHeight } = VESSELS[fleet.active]
    AT.set(v.x, 0, v.z)
    rb.setNextKinematicTranslation(AT)
    EULER.set(0, v.yaw, 0)
    rb.setNextKinematicRotation(QUAT.setFromEuler(EULER))

    // Chase camera astern and above, easing in (snap on the first frame).
    FORWARD.set(Math.sin(v.yaw), 0, Math.cos(v.yaw))
    DESIRED_CAM.copy(AT).addScaledVector(FORWARD, -camDistance * unit)
    DESIRED_CAM.y += camHeight * unit
    if (!placed.current) {
      camera.position.copy(DESIRED_CAM)
      placed.current = true
    } else {
      camera.position.lerp(DESIRED_CAM, Math.min(1, delta * 3))
    }

    // Changing vessels swings the aim across rather than snapping; `settle` runs back up to 1,
    // where the aim locks onto the hull again.
    LOOK_AT.copy(AT)
    LOOK_AT.y += lookHeight * unit
    settle.current = Math.min(1, settle.current + delta * 0.8)
    aim.current.lerp(LOOK_AT, settle.current)
    camera.lookAt(aim.current)
  })

  const { x, z, yaw } = fleet[fleet.active]
  const [hx, hy, hz] = VESSELS[fleet.active].hull
  return (
    <>
      <RigidBody
        ref={body}
        type="kinematicPosition"
        colliders={false}
        position={[x, 0, z]}
        rotation={[0, yaw, 0]}
      >
        <CuboidCollider ref={hull} args={[hx * unit, hy * unit, hz * unit]} />
      </RigidBody>
      <Dynamic>
        <group
          ref={boat}
          position={[fleet.boat.x, 0, fleet.boat.z]}
          rotation={[0, fleet.boat.yaw, 0]}
        >
          <Sailboat physics={false} seed={seed} length={BOAT_LENGTH} sail />
        </group>
        <group
          ref={ship}
          position={[fleet.ship.x, 0, fleet.ship.z]}
          rotation={[0, fleet.ship.yaw, 0]}
        >
          <GoingMerry collider={false} />
        </group>
      </Dynamic>
    </>
  )
}
