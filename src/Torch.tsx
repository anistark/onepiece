// App-side prop: a standing fire torch — a wooden stake with a wrapped head and a live
// flame (Campfire's two-cone flame + flickering warm light, scaled down). Built here for
// the pirate-port dressing; generic enough to be an upstream Runek candidate once the
// design settles. Decorative: no collider.
import { useFrame } from '@react-three/fiber'
import { Dynamic, useLight, useMaterials, useWorld, type WorldComponentProps } from '@runek/core'
import { useRef } from 'react'
import type { Group } from 'three'

export interface TorchProps extends WorldComponentProps {
  /** Stake height to the flame head, in units. */
  height?: number
  /** Stake color; defaults to the world palette's `wood`. */
  poleColor?: string
  flameColor?: string
  /** Peak light intensity. */
  intensity?: number
}

export function Torch({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  seed = 1,
  height = 2.4,
  poleColor,
  flameColor = '#ff7a1a',
  intensity = 6,
}: TorchProps) {
  const { unit, palette } = useWorld()
  const m = useMaterials({
    stake: { color: poleColor ?? palette.wood, roughness: 0.9 },
    head: { color: '#3a2c1c', roughness: 1 },
    flame: { kind: 'basic', color: flameColor, transparent: true, opacity: 0.85, toneMapped: false },
    flameCore: { kind: 'basic', color: '#ffd84d', transparent: true, opacity: 0.9, toneMapped: false },
  })
  const H = height * unit
  const flameRef = useRef<Group>(null)
  // The glow borrows a light from the world's pool instead of mounting its own.
  const glow = useLight({ color: '#ff9a3c', intensity, distance: 9 * unit, decay: 2 })
  const phase = (seed % 17) * 0.7

  useFrame(({ clock }) => {
    const t = clock.elapsedTime + phase
    const n = Math.sin(t * 12) * 0.5 + Math.sin(t * 21 + 1) * 0.3 + Math.sin(t * 8 + 2) * 0.2
    if (flameRef.current) {
      flameRef.current.scale.y = 1 + n * 0.22
      flameRef.current.position.x = n * 0.015 * unit
    }
    glow.intensity = intensity * (1 + n * 0.3)
  })

  return (
    <group position={position} rotation={rotation}>
      {/* stake */}
      <mesh material={m.stake} position={[0, H / 2, 0]} castShadow>
        <cylinderGeometry args={[0.045 * unit, 0.06 * unit, H, 7]} />
      </mesh>
      {/* wrapped head */}
      <mesh material={m.head} position={[0, H, 0]} castShadow>
        <cylinderGeometry args={[0.1 * unit, 0.08 * unit, 0.24 * unit, 8]} />
      </mesh>

      <Dynamic>
        <group ref={flameRef} position={[0, H + 0.12 * unit, 0]}>
          <mesh material={m.flame} position={[0, 0.2 * unit, 0]}>
            <coneGeometry args={[0.12 * unit, 0.44 * unit, 8]} />
          </mesh>
          <mesh material={m.flameCore} position={[0, 0.16 * unit, 0]}>
            <coneGeometry args={[0.065 * unit, 0.3 * unit, 8]} />
          </mesh>
        </group>
      </Dynamic>

      <object3D ref={glow.ref} position={[0, H + 0.3 * unit, 0]} />
    </group>
  )
}
