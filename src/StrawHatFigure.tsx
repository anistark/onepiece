// App-side avatar visual: a stylized low-poly boy in a straw hat, red vest, and blue
// shorts — an evocative silhouette, not an anime-accurate likeness (see plan/reference
// decisions #5). Pure procedural geometry sized to the Player capsule envelope
// (~1.3 units tall, centered at the capsule origin); no physics of its own.
//
// Animation: an idle/walk/run gait, a swim and a ladder climb. Under a Runek `Player` they follow
// the avatar's own motion (`PlayerMotionContext`), so they hold for a touch stick as for the keys.
// Aboard and overboard in the East Blue there is no `Player`, and the gait follows the keyboard
// intent (drei `useKeyboardControls`) that `Helm` moves the figure by.

import { useKeyboardControls } from '@react-three/drei'
import { useFrame } from '@react-three/fiber'
import { PlayerMotionContext } from '@runek/core'
import { type RefObject, useContext, useRef } from 'react'
import type { Group } from 'three'

export interface StrawHatFigureProps {
  /** Vest color. */
  vestColor?: string
  /** Shorts color. */
  shortsColor?: string
  /** Hat straw color. */
  hatColor?: string
  /** Hat band color. */
  bandColor?: string
  /** Skin color. */
  skinColor?: string
  /** Hair color. */
  hairColor?: string
  /** Stand still whatever the keys say, while it's true: at a wheel, say, where they steer. */
  still?: RefObject<boolean>
  /** Swimming, for whoever carries the figure without a `Player`. */
  afloat?: boolean
}

// Limb pivots (hips/shoulders), so a leg/arm swings from its joint rather than its center.
const HIP_Y = -0.33
const SHOULDER_Y = 0.25
const HIP_X = 0.09
const SHOULDER_X = 0.2

// Gait tuning.
const WALK_OMEGA = 9 // stride angular frequency (rad/s)
const RUN_OMEGA = 15
const WALK_AMP = 0.55 // peak leg swing (rad)
const RUN_AMP = 0.95
const ARM_RATIO = 0.75 // arms swing a bit less than legs
const RESPONSE = 12 // how fast the gait eases in/out (higher = snappier)
const WALKS_AT = 0.3 // speed that counts as moving, and as running (units/s)
const RUNS_AT = 3.6

// Swimming: upright and treading when still, lying along the way it goes when moving.
const STROKE_OMEGA = 6
const SWIM_RESPONSE = 6
const PRONE = 1.35 // how far the body tips forward (rad)
const TREAD_RISE = 0.2 // lifts the chin clear of the water a `Player` floats in
const PRONE_RISE = 0.34 // and the back up to the surface
const RUNG = 0.3 // a ladder's rung spacing: one reach of a hand

export function StrawHatFigure({
  vestColor = '#d33a2f',
  shortsColor = '#3f5fb0',
  hatColor = '#e6c775',
  bandColor = '#c22a20',
  skinColor = '#e8b98c',
  hairColor = '#1c1c1c',
  still,
  afloat = false,
}: StrawHatFigureProps) {
  const motion = useContext(PlayerMotionContext)
  const root = useRef<Group>(null)
  const legL = useRef<Group>(null)
  const legR = useRef<Group>(null)
  const armL = useRef<Group>(null)
  const armR = useRef<Group>(null)

  const [, getKeys] = useKeyboardControls()

  // Smoothed gait state, persisted across frames.
  const phase = useRef(0)
  const moving = useRef(0) // 0 idle → 1 walking
  const running = useRef(0) // 0 walk → 1 run
  const wet = useRef(0) // 0 on foot → 1 swimming
  const prone = useRef(0) // 0 upright → 1 lying forward in the water
  const climbing = useRef(0) // 0 → 1 on a ladder or hauling out

  useFrame((_, rawDelta) => {
    const delta = Math.min(rawDelta, 0.05) // clamp to survive tab-out hitches
    const k = 1 - Math.exp(-RESPONSE * delta)

    const keys = getKeys()
    const m = motion?.current
    const wantsMove = m
      ? m.speed > WALKS_AT
      : !still?.current && (keys.forward || keys.backward || keys.leftward || keys.rightward)
    const wantsRun = m ? m.speed > RUNS_AT : keys.run
    moving.current += ((wantsMove ? 1 : 0) - moving.current) * k
    running.current += ((wantsMove && wantsRun ? 1 : 0) - running.current) * k

    const swim = m ? m.swim : afloat ? 'swim' : null
    const deep = swim != null && swim !== 'swim'
    const onLadder = m?.climb != null || m?.ledge != null
    const ks = 1 - Math.exp(-SWIM_RESPONSE * delta)
    wet.current += ((swim ? 1 : 0) - wet.current) * ks
    prone.current += ((swim && (deep || wantsMove) ? 1 : 0) - prone.current) * ks
    climbing.current += ((onLadder ? 1 : 0) - climbing.current) * k
    const dry = (1 - wet.current) * (1 - climbing.current)

    const gait = WALK_OMEGA + (RUN_OMEGA - WALK_OMEGA) * running.current
    phase.current +=
      delta * (gait * moving.current * (1 - wet.current) + STROKE_OMEGA * wet.current)

    const swing = Math.sin(phase.current)
    const legAmp = dry * moving.current * (WALK_AMP + (RUN_AMP - WALK_AMP) * running.current)
    const armAmp = legAmp * ARM_RATIO

    // Lying forward the arms pull over in turn, as a crawl; under water they point ahead. Upright
    // they scull out in front.
    const lying = wet.current * prone.current
    const treading = wet.current - lying
    const kick = wet.current * 0.3 * Math.sin(phase.current * (1 + prone.current))
    const reach = deep ? -Math.PI : 0
    const crawl = deep ? 0 : -(phase.current % (Math.PI * 2))
    // Hand over hand, a rung at a time.
    const rung = Math.sin(((m?.climb ?? 0) / RUNG) * Math.PI) * 0.35 * climbing.current

    if (legL.current) legL.current.rotation.x = swing * legAmp + kick - rung
    if (legR.current) legR.current.rotation.x = -swing * legAmp - kick + rung
    // Arms counter-swing to the legs.
    const arm = (side: number) =>
      side * -swing * armAmp +
      lying * (reach + crawl + (side > 0 || deep ? 0 : Math.PI)) +
      treading * (-1.1 + side * 0.3 * swing) +
      climbing.current * -2.2 +
      side * rung
    if (armL.current) armL.current.rotation.x = arm(1)
    if (armR.current) armR.current.rotation.x = arm(-1)

    if (root.current) {
      // Vertical bounce on each footfall + a lean into a run.
      const bounce = Math.abs(swing) * 0.05 * moving.current * dry
      const rise = deep ? 0 : treading * TREAD_RISE + lying * PRONE_RISE
      root.current.position.y = bounce + rise
      root.current.rotation.x = -0.16 * running.current * dry + PRONE * lying
    }
  })

  return (
    <group ref={root}>
      {/* legs (+ sandals) as hip-pivoted swing groups */}
      {[-1, 1].map((s) => (
        <group key={`leg${s}`} ref={s < 0 ? legL : legR} position={[HIP_X * s, HIP_Y, 0]}>
          <mesh position={[0, -0.29, 0.02]} castShadow>
            <boxGeometry args={[0.12, 0.05, 0.22]} />
            <meshStandardMaterial color="#7a4f2a" roughness={0.9} />
          </mesh>
          <mesh position={[0, -0.14, 0]} castShadow>
            <cylinderGeometry args={[0.045, 0.05, 0.28, 10]} />
            <meshStandardMaterial color={skinColor} roughness={0.8} />
          </mesh>
        </group>
      ))}
      {/* rolled-up shorts: slimmer than the vest and overlapping up inside it, so no two
          parallel faces sit close enough to z-fight */}
      <mesh position={[0, -0.21, 0]} castShadow>
        <boxGeometry args={[0.29, 0.25, 0.19]} />
        <meshStandardMaterial color={shortsColor} roughness={0.9} />
      </mesh>
      {[-0.09, 0.09].map((x) => (
        <mesh key={`cuff${x}`} position={[x, -0.36, 0]} castShadow>
          <cylinderGeometry args={[0.066, 0.066, 0.06, 10]} />
          <meshStandardMaterial color={shortsColor} roughness={0.9} />
        </mesh>
      ))}
      {/* sleeveless vest */}
      <mesh position={[0, 0.09, 0]} castShadow>
        <boxGeometry args={[0.32, 0.36, 0.2]} />
        <meshStandardMaterial color={vestColor} roughness={0.85} />
      </mesh>
      {/* bare arms as shoulder-pivoted swing groups */}
      {[-1, 1].map((s) => (
        <group
          key={`arm${s}`}
          ref={s < 0 ? armL : armR}
          position={[SHOULDER_X * s, SHOULDER_Y, 0]}
        >
          <mesh position={[0, -0.17, 0]} castShadow>
            <cylinderGeometry args={[0.04, 0.045, 0.34, 10]} />
            <meshStandardMaterial color={skinColor} roughness={0.8} />
          </mesh>
        </group>
      ))}
      {/* head */}
      <mesh position={[0, 0.42, 0]} castShadow>
        <sphereGeometry args={[0.16, 14, 10]} />
        <meshStandardMaterial color={skinColor} roughness={0.8} />
      </mesh>
      {/* hair fringe under the hat */}
      <mesh position={[0, 0.47, -0.01]} scale={[1.03, 0.72, 1.03]} castShadow>
        <sphereGeometry args={[0.165, 14, 10]} />
        <meshStandardMaterial color={hairColor} roughness={0.95} />
      </mesh>
      {/* straw hat: brim, crown, dome, band */}
      <mesh position={[0, 0.565, 0]} castShadow>
        <cylinderGeometry args={[0.34, 0.36, 0.025, 18]} />
        <meshStandardMaterial color={hatColor} roughness={0.95} flatShading />
      </mesh>
      <mesh position={[0, 0.62, 0]} castShadow>
        <cylinderGeometry args={[0.16, 0.185, 0.1, 14]} />
        <meshStandardMaterial color={hatColor} roughness={0.95} flatShading />
      </mesh>
      <mesh position={[0, 0.67, 0]} scale={[1, 0.55, 1]} castShadow>
        <sphereGeometry args={[0.16, 14, 8]} />
        <meshStandardMaterial color={hatColor} roughness={0.95} flatShading />
      </mesh>
      <mesh position={[0, 0.598, 0]}>
        <cylinderGeometry args={[0.2, 0.2, 0.045, 14]} />
        <meshStandardMaterial color={bandColor} roughness={0.9} />
      </mesh>
    </group>
  )
}
