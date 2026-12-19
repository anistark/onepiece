import { useFrame, useThree } from '@react-three/fiber'
import {
  CapsuleCollider,
  CuboidCollider,
  type RapierCollider,
  type RapierRigidBody,
  RigidBody,
} from '@react-three/rapier'
import {
  Dynamic,
  type PlayerMotion,
  PlayerMotionContext,
  useGround,
  useWorld,
  type WorldComponentProps,
} from '@runek/core'
import { useEffect, useRef, useState } from 'react'
import { Euler, type Group, type Mesh, type Object3D, Quaternion, Vector3 } from 'three'
import { GoingMerry } from '../GoingMerry'
import { Sailboat } from '../runek/Sailboat'
import { breaks, LEVEL, shipShape } from '../runek/surfaces/ship'
import { StrawHatFigure } from '../StrawHatFigure'
import {
  type Fleet,
  getFleet,
  type Pose,
  type Station,
  saveFleet,
  setBridge,
  setTransfer,
  takeBoarding,
  takeHelm,
  takeTransfer,
  type VesselKey,
} from './store'
import { CAPSULE, DECK_SPACE, STANDING, useDeckWalker, type V3 } from './useDeckWalker'
import { along as straight, useSailorInput } from './useSailorInput'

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
  /** Turn rate, in radians/second: the boat's on the tiller, the ship's at full rudder. */
  turnRate: number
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
    hull: [1.2, 0.6, 3],
    draft: 0.8,
    board: 'Board the boat',
  },
  ship: {
    speed: 22,
    response: 0.3,
    turnRate: 0.45,
    hull: [4.75, 2, 15],
    draft: 3.6,
    board: 'Board the ship',
  },
}

const BOAT_LENGTH = 6
/** The boat's chase camera: astern, above the waterline, and how high it aims. */
const BOAT_CAM = { distance: 11, height: 5.5, aim: 1.5 }

// The ship has no tiller. The wheel goes over and comes back at its own pace, the rudder needs
// water moving past it to bite, and she takes a moment to start swinging and to stop.
const WHEEL_OVER = 1.2 // how fast the wheel goes over, per second
const WHEEL_BACK = 0.8 // how fast it eases back to centre once let go
const WHEEL_SPIN = 2.4 // radians of wheel at full rudder
const STEERAGE = 0.35 // fraction of top speed where the rudder has full effect
const SWING = 1.2 // how fast her rate of turn follows the rudder, per second
const TRIM = 0.45 // sail trimmed in or out, per second
const ASTERN = -0.4 // sails backed: the most she'll make going astern

// The helmsman's place, aft of the wheel `Ship` puts on the quarterdeck.
const WHEEL_Z = breaks(shipShape(30, 9.5)).zQ - 2.2
const WHEEL_SPOT: V3 = [0, LEVEL.quarter + STANDING, WHEEL_Z - 0.95]
const WHEEL_REACH = 2.2
/** The camera on foot, and over the helmsman's shoulder: wide of the aft mast behind them. */
const DECK_BOOM = 4.4
const BELOW_BOOM = 2.2
/** Under this height you're below the main deck, where there's less room for a camera. */
const BELOW = LEVEL.main + 0.2
const WHEEL_BOOM = 3.4
const WHEEL_SHOULDER = 1.15
const WAIST: V3 = [2.6, LEVEL.main + STANDING + 0.05, 2]
// In the water you're out in the world, not in her frame: she sails on without you.
const SWIM = 3.6
const SWIM_FAST = 5.2
const SWIMMER_HULL: Vessel['hull'] = [0.4, 0.6, 0.4]
/** How near her hull, or the boat, you can be and still haul yourself aboard. */
const CLIMB_ABOARD = 5
const WATER_BOOM = 5
/** How deep the swimmer's figure sits, and the least water a swimmer can use. */
const AFLOAT = -0.6
const SHOAL = -0.5
/** The figure's origin sits a little under the capsule's centre, so its sandals meet the deck. */
const FIGURE_DROP = 0.1
/** Frames to hold her at `DECK_SPACE` so every collider she owns has mounted there. */
const LAUNCH_FRAMES = 3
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
/** The ship adds how her sails are trimmed, the wheel, and her rate of turn. */
type UnderSail = Underway & { sail: number; rudder: number; swing: number }

const FORWARD = new Vector3()
const AT = new Vector3()
const DESIRED_CAM = new Vector3()
const LOOK_AT = new Vector3()
const AIM_LOCAL = new Vector3()
const DROP = new Vector3()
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

/** A point in a hull's own frame, back out in the world. */
function fromHull(p: { x: number; y: number; z: number }, at: Pose, out: Vector3) {
  const sin = Math.sin(at.yaw)
  const cos = Math.cos(at.yaw)
  return out.set(at.x + p.x * cos + p.z * sin, p.y, at.z + p.z * cos - p.x * sin)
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
 * The East Blue's two vessels and the controller that sails them. You start in the boat: throttle
 * on forward/back, an instant tiller on left/right, and a chase camera astern. A touch stick
 * does the same jobs as the keys. Boarding the ship
 * puts you on her deck on foot (see `useDeckWalker`). Take the wheel and she handles like what she
 * is: left/right turn a wheel that spins and eases back, forward/back trim the sails, and that
 * trim holds when you let go, so she keeps sailing while you walk her decks. Climb the rail and go
 * over the side and you're swimming, in the world rather than her frame; she heaves to so you can
 * get back to her. Whatever you leave coasts to a stop. Only what you're on owns the kinematic
 * body, so a hull left at a port can't hold its prompt open. Collisions are worked out here rather than by rapier, since a
 * kinematic body answers to nothing: land and docks come from the world's ground query, and the
 * hulls fend off each other. The hulls stay pure procedural props; all the control logic lives
 * here, per the project's traversal layer.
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
  const getInput = useSailorInput()

  // Mutated every frame: the sim's state, not React's. Resumes from the last visit to this sea.
  const [fleet] = useState(() => {
    const saved = getFleet()
    const start = (at: typeof position, turn: typeof rotation): Pose => ({
      x: at[0],
      z: at[2],
      yaw: turn[1],
    })
    const boarding = takeBoarding()
    return {
      active: boarding ? 'ship' : (saved?.active ?? ('boat' as VesselKey)),
      station: (saved?.active === 'ship' && !boarding ? 'wheel' : 'deck') as Exclude<
        Station,
        'boat'
      >,
      swimmer: { x: 0, z: 0, yaw: 0, vel: 0 } as Underway,
      boat: { ...(saved?.boat ?? start(position, rotation)), vel: 0 } as Underway,
      ship: {
        ...(saved?.ship ?? start(shipPosition, shipRotation)),
        vel: 0,
        sail: 0,
        rudder: 0,
        swing: 0,
      } as UnderSail,
    }
  })

  const body = useRef<RapierRigidBody>(null)
  const hull = useRef<RapierCollider>(null)
  const boat = useRef<Group>(null)
  const ship = useRef<Group>(null)
  const figure = useRef<Group>(null)
  const swimmerFigure = useRef<Group>(null)
  const wheel = useRef<Object3D | null>(null)
  // What a `Player` publishes for its body, for the figure here to walk and swim by.
  const motion = useRef<PlayerMotion>({
    speed: 0,
    distance: 0,
    vertical: 0,
    grounded: true,
    heading: 0,
    lookYaw: 0,
    lookPitch: 0,
  })
  const aim = useRef(new Vector3())
  const camLocal = useRef(new Vector3())
  const settle = useRef(1)
  const placed = useRef(false)
  const launching = useRef(LAUNCH_FRAMES)
  const spawn = fleet.station === 'wheel' ? WHEEL_SPOT : WAIST
  const walker = useDeckWalker(spawn)

  useEffect(
    () => () => {
      saveFleet(fleet)
      setTransfer(null)
      setBridge(null)
    },
    [fleet],
  )

  // `Ship` has no prop for the wheel, but its rim and spokes share a group we can turn.
  useEffect(() => {
    ship.current?.traverse((o) => {
      const shape = (o as Mesh).geometry as { type?: string; parameters?: { radius?: number } }
      if (shape?.type === 'TorusGeometry' && shape.parameters?.radius === 0.62) {
        wheel.current = o.parent
      }
    })
  }, [])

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
    // Her colliders stay wherever she is when they mount, so keep her at `DECK_SPACE` until then.
    if (launching.current > 0) {
      launching.current--
      return
    }
    const delta = Math.min(dt, 0.05) // clamp so a stutter can't fling a hull
    const input = getInput()
    const w = walker.state.current
    const was = { x: w.x, z: w.z }

    const fitHull = ([x, y, z]: Vessel['hull']) =>
      hull.current?.setHalfExtents({ x: x * unit, y: y * unit, z: z * unit })

    // What's in reach: from a vessel, the other one alongside; from the water, either of them.
    const swimmer = fleet.swimmer
    const inWater = fleet.station === 'water'
    let offer: VesselKey | null = null
    if (inWater) {
      const { across, along } = toHull(swimmer.x, swimmer.z, fleet.ship)
      const [halfBeam, , halfLength] = VESSELS.ship.hull
      const a = (halfBeam + CLIMB_ABOARD) * unit
      const b = (halfLength + CLIMB_ABOARD) * unit
      if (Math.hypot(across / a, along / b) < 1) offer = 'ship'
      else if (
        Math.hypot(swimmer.x - fleet.boat.x, swimmer.z - fleet.boat.z) <
        CLIMB_ABOARD * unit
      ) {
        offer = 'boat'
      }
    } else if (alongside(fleet, unit)) {
      offer = fleet.active === 'boat' ? 'ship' : 'boat'
    }
    setTransfer(offer ? VESSELS[offer].board : null)
    if (takeTransfer() && offer) {
      fleet.active = offer
      fitHull(VESSELS[offer].hull)
      settle.current = 0
      fleet.station = 'deck'
      if (offer === 'ship') {
        // Over the side nearest you, looking forward along the deck, with the camera coming along
        // from wherever it is now.
        const from = inWater ? swimmer : fleet.boat
        const side = toHull(from.x, from.z, fleet.ship).across < 0 ? -1 : 1
        walker.place([side * WAIST[0], WAIST[1], WAIST[2]], 0)
        const here = toHull(camera.position.x, camera.position.z, fleet.ship)
        camLocal.current.set(here.across, camera.position.y, here.along)
      }
    }

    const swimming = fleet.station === 'water'
    const aboard = fleet.active === 'ship' && !swimming
    const reachable =
      aboard &&
      fleet.station === 'deck' &&
      Math.hypot(w.x - WHEEL_SPOT[0], w.z - WHEEL_SPOT[2]) < WHEEL_REACH &&
      Math.abs(w.y - WHEEL_SPOT[1]) < 0.6
    if (takeHelm()) {
      if (aboard && fleet.station === 'wheel') {
        fleet.station = 'deck'
      } else if (reachable) {
        fleet.station = 'wheel'
        walker.place(WHEEL_SPOT, 0)
        w.pitch = -0.06
      }
    }
    const steering = aboard && fleet.station === 'wheel'

    for (const key of ['boat', 'ship'] as const) {
      const v = fleet[key]
      const { speed, response, turnRate } = VESSELS[key]
      const helm = key === fleet.active && !swimming

      // A move is only refused if it goes from clear to blocked, so a hull shoved onto something
      // can always work its way off again.
      const blocked = (next: Pose) => aground(key, next) && !aground(key, v)

      // Steer (bow at local +Z, so heading = (sin yaw, 0, cos yaw)).
      let turn: number
      if (key === 'ship') {
        const s = fleet.ship
        if (steering) {
          const sail = s.sail + straight(input.ahead) * TRIM * delta
          s.sail = Math.min(1, Math.max(ASTERN, sail))
        }
        if (!helm) s.sail = 0
        const goal = steering ? straight(input.left) : 0
        const step = (goal ? WHEEL_OVER : WHEEL_BACK) * delta
        s.rudder += Math.min(step, Math.max(-step, goal - s.rudder))
        const bite = Math.min(1, Math.abs(s.vel) / (speed * STEERAGE)) * Math.sign(s.vel)
        s.swing += (s.rudder * turnRate * bite - s.swing) * Math.min(1, delta * SWING)
        turn = s.swing * delta
      } else {
        turn = helm ? input.left * turnRate * delta : 0
      }
      if (turn) {
        if (blocked({ ...v, yaw: v.yaw + turn })) {
          if (key === 'ship') fleet.ship.swing = 0
        } else {
          v.yaw += turn
        }
      }

      // Toward target speed: the ship's sails set it and hold it; the boat's throttle needs a hand
      // on it. Reverse is slower, and an empty hull just coasts down.
      const target =
        key === 'ship'
          ? fleet.ship.sail * speed
          : !helm
            ? 0
            : input.ahead * speed * (input.ahead < 0 ? 0.4 : 1)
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

    if (wheel.current) wheel.current.rotation.z = -fleet.ship.rudder * WHEEL_SPIN

    // Drive the kinematic body with whatever you're on, or with you if you're in the water.
    const v = swimming ? swimmer : fleet[fleet.active]
    AT.set(v.x, 0, v.z)
    rb.setNextKinematicTranslation(AT)
    EULER.set(0, v.yaw, 0)
    rb.setNextKinematicRotation(QUAT.setFromEuler(EULER))

    setBridge({
      station: swimming ? 'water' : aboard ? fleet.station : 'boat',
      helm: steering ? 'Let go of the helm' : reachable ? 'Take the helm' : null,
      sail: aboard ? Math.round(fleet.ship.sail * 10) * 10 : 0,
    })

    settle.current = Math.min(1, settle.current + delta * 0.8)
    if (aboard) {
      // On foot or at the wheel, everything happens in her frame: walking, the figure and the
      // camera. So she can't sail out from under the view, whatever speed she's making.
      walker.look(input, delta)
      if (!steering && walker.walk(input, delta)) {
        // Over the side. She heaves to, or she'd sail away and leave you; from here you're in
        // the world, so your view turns with you rather than with her.
        fromHull({ x: w.x, y: 0, z: w.z }, fleet.ship, DROP)
        swimmer.x = DROP.x
        swimmer.z = DROP.z
        w.yaw += fleet.ship.yaw
        w.facing += fleet.ship.yaw
        fleet.station = 'water'
        fitHull(SWIMMER_HULL)
        settle.current = 0
      }
      const { reach, cam, aim: ahead } = steering
        ? walker.boom(WHEEL_BOOM * unit, WHEEL_SHOULDER * unit)
        : walker.boom((w.y < BELOW ? BELOW_BOOM : DECK_BOOM) * unit)
      const rate = 3 + 13 * settle.current
      const [cx, cy, cz] = cam
      DESIRED_CAM.set(cx, cy, cz)
      if (!placed.current) camLocal.current.copy(DESIRED_CAM)
      else camLocal.current.lerp(DESIRED_CAM, Math.min(1, delta * rate))
      placed.current = true
      fromHull(camLocal.current, fleet.ship, camera.position)
      fromHull(AIM_LOCAL.set(ahead[0], ahead[1], ahead[2]), fleet.ship, LOOK_AT)
      if (figure.current) {
        figure.current.visible = reach > 0.9 * unit
        figure.current.position.set(w.x, w.y - FIGURE_DROP, w.z)
        figure.current.rotation.y = w.facing
      }
      if (swimmerFigure.current) swimmerFigure.current.visible = false
    } else if (swimming) {
      walker.look(input, delta)
      const { ahead, left: across } = input
      const sin = Math.sin(w.yaw)
      const cos = Math.cos(w.yaw)
      let mx = sin * ahead + cos * across
      let mz = cos * ahead - sin * across
      const length = Math.hypot(mx, mz)
      if (length > 0) {
        const speed = ((input.run ? SWIM_FAST : SWIM) * unit * Math.min(1, length)) / length
        mx *= speed
        mz *= speed
        const turn = Math.atan2(mx, mz) - w.facing
        w.facing += Math.atan2(Math.sin(turn), Math.cos(turn)) * Math.min(1, delta * 8)
        const nx = swimmer.x + mx * delta
        const nz = swimmer.z + mz * delta
        const h = seabed(nx, nz)
        const solid =
          (h !== sea && h > SHOAL * unit) ||
          hazards.some(([x, z, r]) => Math.hypot(nx - x * unit, nz - z * unit) < (r + 0.6) * unit)
        if (!solid) {
          swimmer.x = nx
          swimmer.z = nz
        }
      }
      fend({ boat: swimmer, ship: fleet.ship }, unit)

      if (figure.current) figure.current.visible = false
      if (swimmerFigure.current) {
        swimmerFigure.current.visible = true
        swimmerFigure.current.position.set(swimmer.x, AFLOAT * unit, swimmer.z)
        swimmerFigure.current.rotation.y = w.facing
      }
      // Your view, from behind and above the swell, in the world's frame.
      FORWARD.set(Math.sin(w.yaw), 0, Math.cos(w.yaw))
      AT.set(swimmer.x, 0, swimmer.z)
      DESIRED_CAM.copy(AT).addScaledVector(FORWARD, -WATER_BOOM * unit * Math.cos(w.pitch))
      DESIRED_CAM.y = Math.max(1, 1.2 - Math.sin(w.pitch) * WATER_BOOM) * unit
      camera.position.lerp(DESIRED_CAM, Math.min(1, delta * (3 + 7 * settle.current)))
      LOOK_AT.copy(AT).addScaledVector(FORWARD, 10 * unit)
      LOOK_AT.y = (1 + Math.sin(w.pitch) * 10) * unit
    } else {
      if (figure.current) figure.current.visible = false
      if (swimmerFigure.current) swimmerFigure.current.visible = false
      // Chase camera astern and above, easing in (snap on the first frame).
      FORWARD.set(Math.sin(v.yaw), 0, Math.cos(v.yaw))
      DESIRED_CAM.copy(AT).addScaledVector(FORWARD, -BOAT_CAM.distance * unit)
      DESIRED_CAM.y += BOAT_CAM.height * unit
      if (!placed.current) {
        camera.position.copy(DESIRED_CAM)
        placed.current = true
      } else {
        camera.position.lerp(DESIRED_CAM, Math.min(1, delta * 3))
      }
      LOOK_AT.copy(AT)
      LOOK_AT.y += BOAT_CAM.aim * unit
    }

    const m = motion.current
    m.swim = fleet.station === 'water' ? 'swim' : null
    m.speed = swimming
      ? Math.hypot(input.ahead, input.left) * SWIM
      : aboard && !steering && delta > 0
        ? Math.hypot(w.x - was.x, w.z - was.z) / delta
        : 0

    // Changing vessels swings the aim across rather than snapping; `settle` runs back up to 1,
    // where the aim locks on again.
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
      <RigidBody
        ref={walker.body}
        type="kinematicPosition"
        colliders={false}
        position={[
          spawn[0] + DECK_SPACE[0],
          spawn[1] + DECK_SPACE[1],
          spawn[2] + DECK_SPACE[2],
        ]}
      >
        <CapsuleCollider ref={walker.capsule} args={CAPSULE} />
      </RigidBody>
      <Dynamic>
        <group
          ref={boat}
          position={[fleet.boat.x, 0, fleet.boat.z]}
          rotation={[0, fleet.boat.yaw, 0]}
        >
          <Sailboat physics={false} seed={seed} length={BOAT_LENGTH} sail />
        </group>
        <group ref={ship} position={DECK_SPACE}>
          <GoingMerry furnish lanterns />
          <group ref={figure} visible={false}>
            <PlayerMotionContext.Provider value={motion}>
              <StrawHatFigure />
            </PlayerMotionContext.Provider>
          </group>
        </group>
        <group ref={swimmerFigure} visible={false}>
          <PlayerMotionContext.Provider value={motion}>
            <StrawHatFigure />
          </PlayerMotionContext.Provider>
        </group>
      </Dynamic>
    </>
  )
}
