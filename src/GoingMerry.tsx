// App-side set piece: the vendored Runek `Ship`, dressed as a small caravel in the spirit of the
// Going Merry — honey planking, a ram's head at the prow, one big sail carrying a straw-hat
// skull, a short aft mast and a crow's nest. Like SkullRock this stays in this repo (decisions
// #3 and #5): `Ship` upstream is IP-neutral and the shaping here is evocative, not accurate.
// The hull is left to `Ship`; this file only adds what its props can't. Bow at local +Z, origin
// on the waterline at midships, same as `Ship`. `Helm` sails it. It can ride a moving parent
// because `Ship`'s bodies are all fixed: their meshes follow the parent while their colliders stay
// where they mounted, which is what `useDeckWalker` walks on.
import { BallCollider, CuboidCollider, CylinderCollider, RigidBody } from '@react-three/rapier'
import { useMaterials, useWorld } from '@runek/core'
import { useEffect, useMemo, useRef } from 'react'
import {
  BufferAttribute,
  BufferGeometry,
  CatmullRomCurve3,
  Color,
  DoubleSide,
  type Group,
  type LineSegments,
  type Material,
  type Mesh,
  TubeGeometry,
  Vector3,
} from 'three'
import { Ship, type ShipProps } from './runek/Ship'
import { rigLayout } from './runek/ship/rigging'
import { bowZ, LEVEL, shipLayout, shipShape } from './runek/surfaces/ship'

export type GoingMerryProps = Omit<ShipProps, 'masts' | 'sails'> & {
  /** Fleece and face of the ram at the prow. */
  fleeceColor?: string
  /** The ram's curled horns. */
  hornColor?: string
  /** The painted skull and crossbones on the mainsail. */
  emblemColor?: string
  /** The straw hat on the skull. */
  hatColor?: string
  /** The hat's band. */
  hatBandColor?: string
}

type V3 = [number, number, number]

/** Where the ram's head sits: its crown level with the forecastle, one step down from the rail. */
const RAM_Y = LEVEL.fore - 1.8

/** `Ship` always runs out a bowsprit, and a caravel with a ram at her prow has none: it would
 *  spear the head and hide anyone standing on it. So it's hidden here, and the stays that led
 *  out along it are brought back to the stem head. */
function dropBowsprit(ship: Group, stem: number) {
  ship.traverse((o) => {
    const shape = (o as Mesh).geometry as
      | (BufferGeometry & { parameters?: { radiusTop?: number; radiusBottom?: number } })
      | undefined
    if (shape?.parameters?.radiusBottom === 0.24 && shape.parameters.radiusTop === 0.1) {
      o.visible = false
    }
    if (!(o as LineSegments).isLineSegments || !shape) return
    const p = shape.attributes.position
    for (let i = 0; i < p.count; i++) {
      if (Math.abs(p.getX(i)) < 0.01 && p.getZ(i) > stem - 3) {
        p.setXYZ(i, 0, LEVEL.fore + 1.05, stem)
      }
    }
    p.needsUpdate = true
  })
}

/** The mainsail's outline: from its head yard down to a foot clear of the deck. */
interface SailCut {
  z: number
  top: number
  bottom: number
  head: number
  foot: number
  belly: number
}

/** Half the sail's width at v: full shoulders, so it covers the yard behind it, then drawn in to
 *  the head. */
const sailHalf = (s: SailCut, v: number) => s.foot + (s.head - s.foot) * v ** 3

/** A point on the cloth for sail coordinates u (0..1 across), v (0..1 foot to head). */
function sailAt(s: SailCut, u: number, v: number): V3 {
  const bag = Math.sin(Math.PI * u) ** 0.8 * Math.sin(Math.PI * (1 - v) * 0.85)
  return [(-1 + 2 * u) * sailHalf(s, v), s.bottom + (s.top - s.bottom) * v, s.z + s.belly * bag]
}

/** A grid of quads through `at`, optionally painted one colour. */
class Patches {
  readonly pos: number[] = []
  readonly col: number[] = []
  readonly idx: number[] = []

  grid(nu: number, nv: number, at: (u: number, v: number) => V3, color?: Color) {
    const start = this.pos.length / 3
    for (let j = 0; j <= nv; j++)
      for (let i = 0; i <= nu; i++) {
        this.pos.push(...at(i / nu, j / nv))
        if (color) this.col.push(color.r, color.g, color.b)
      }
    const row = nu + 1
    for (let j = 0; j < nv; j++)
      for (let i = 0; i < nu; i++) {
        const a = start + j * row + i
        this.idx.push(a, a + 1, a + row, a + 1, a + row + 1, a + row)
      }
  }

  geometry() {
    const g = new BufferGeometry()
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3))
    if (this.col.length) g.setAttribute('color', new BufferAttribute(new Float32Array(this.col), 3))
    g.setIndex(this.idx)
    g.computeVertexNormals()
    return g
  }
}

function buildSail(s: SailCut) {
  const p = new Patches()
  p.grid(16, 16, (u, v) => sailAt(s, u, v))
  return p.geometry()
}

/** The emblem is painted through the cloth, so it reads from ahead and from astern. Each part is
 *  a small patch laid over the sail's belly, one layer proud of the part beneath it. */
function buildEmblem(s: SailCut, ink: Color, cloth: Color, hat: Color, band: Color, size: number) {
  const p = new Patches()
  const midY = s.bottom + (s.top - s.bottom) * 0.5
  const lay = (x: number, y: number, layer: number, face: number): V3 => {
    const v = (midY + y * size - s.bottom) / (s.top - s.bottom)
    const u = (x * size) / sailHalf(s, v) / 2 + 0.5
    const [px, py, pz] = sailAt(s, u, v)
    return [px, py, pz + face * (0.05 + layer * 0.04)]
  }
  const disc = (
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    layer: number,
    color: Color,
    face: number,
    arc = Math.PI * 2,
  ) =>
    p.grid(
      28,
      5,
      (u, v) => lay(cx + rx * v * Math.cos(u * arc), cy + ry * v * Math.sin(u * arc), layer, face),
      color,
    )
  const bar = (
    ax: number,
    ay: number,
    bx: number,
    by: number,
    w: number,
    layer: number,
    color: Color,
    face: number,
  ) => {
    const l = Math.hypot(bx - ax, by - ay)
    const nx = (-(by - ay) / l) * w
    const ny = ((bx - ax) / l) * w
    p.grid(
      10,
      2,
      (u, v) =>
        lay(
          ax + (bx - ax) * u + nx * (2 * v - 1),
          ay + (by - ay) * u + ny * (2 * v - 1),
          layer,
          face,
        ),
      color,
    )
  }
  for (const face of [1, -1]) {
    for (const side of [-1, 1]) {
      const end: [number, number] = [side * 1.02, 0.14]
      const tail: [number, number] = [-side * 1.02, -1.02]
      bar(end[0], end[1], tail[0], tail[1], 0.11, 0, ink, face)
      for (const [x, y] of [end, tail])
        for (const k of [-1, 1]) disc(x + k * 0.09, y + 0.1 * side * k, 0.15, 0.15, 0, ink, face)
    }
    disc(0, -0.08, 0.68, 0.66, 1, ink, face)
    disc(0, -0.66, 0.42, 0.3, 1, ink, face)
    for (const side of [-1, 1]) disc(side * 0.27, -0.16, 0.19, 0.2, 2, cloth, face)
    disc(0, -0.42, 0.07, 0.09, 2, cloth, face)
    for (const x of [-0.2, 0, 0.2]) bar(x, -0.78, x, -0.56, 0.028, 2, cloth, face)
    disc(0, 0.34, 0.6, 0.56, 3, hat, face, Math.PI)
    bar(-0.585, 0.46, 0.585, 0.46, 0.1, 4, band, face)
    disc(0, 0.34, 1.02, 0.15, 5, hat, face)
  }
  return p.geometry()
}

/** A ram's horn: a flat spiral coiling back and down from the temple, tapering to its tip. */
function buildHorn(side: number) {
  const pts: Vector3[] = []
  const turns = 1.55
  for (let i = 0; i <= 28; i++) {
    const t = i / 28
    const a = 2.5 - t * turns * Math.PI * 2
    const r = 0.86 * (1 - t * 0.78)
    pts.push(
      new Vector3(
        side * (0.86 + 0.5 * t),
        0.02 + r * Math.sin(a),
        -0.3 + r * Math.cos(a) * 0.95,
      ),
    )
  }
  const curve = new CatmullRomCurve3(pts)
  const g = new TubeGeometry(curve, 56, 0.3, 10, false)
  const p = g.attributes.position
  const ring = 11
  for (let i = 0; i < p.count; i++) {
    const t = Math.floor(i / ring) / 56
    const c = curve.getPointAt(t)
    const k = 1 - 0.74 * t
    p.setXYZ(
      i,
      c.x + (p.getX(i) - c.x) * k,
      c.y + (p.getY(i) - c.y) * k,
      c.z + (p.getZ(i) - c.z) * k,
    )
  }
  g.computeVertexNormals()
  return g
}

/** Tufts of fleece round the crown and down the neck, on a fixed golden-angle spiral. */
const FLEECE: { p: V3; r: number }[] = Array.from({ length: 22 }, (_, i) => {
  const a = i * 2.399963
  const y = 1 - (i / 21) * 1.5
  const ring = Math.sqrt(Math.max(0, 1 - y * y))
  return {
    p: [Math.cos(a) * ring * 0.9, 0.08 + y * 0.92, -0.42 + Math.sin(a) * ring * 0.86],
    r: 0.36 + (i % 3) * 0.05,
  }
})

function RamHead({
  position,
  fleece,
  face,
  horn,
  dark,
}: {
  position: V3
  fleece: Material
  face: Material
  horn: Material
  dark: Material
}) {
  const horns = useMemo(() => [buildHorn(-1), buildHorn(1)], [])
  useEffect(() => () => horns.forEach((g) => g.dispose()), [horns])
  return (
    <group position={position} scale={1.35}>
      <mesh material={face} position={[0, -1.1, -0.95]} rotation={[0.72, 0, 0]} castShadow>
        <cylinderGeometry args={[0.8, 0.34, 3.1, 14]} />
      </mesh>
      <mesh material={face} scale={[0.92, 0.98, 1.12]} castShadow>
        <sphereGeometry args={[1.02, 22, 16]} />
      </mesh>
      <mesh material={face} position={[0, -0.32, 0.9]} scale={[0.82, 0.68, 0.86]} castShadow>
        <sphereGeometry args={[0.72, 18, 12]} />
      </mesh>
      {FLEECE.map(({ p, r }) => (
        <mesh key={p.join()} material={fleece} position={p} castShadow>
          <icosahedronGeometry args={[r, 1]} />
        </mesh>
      ))}
      {[-1, 1].map((s) => (
        <group key={s}>
          <mesh material={dark} position={[s * 0.5, 0.2, 0.86]} scale={[0.8, 1, 0.6]}>
            <sphereGeometry args={[0.2, 14, 10]} />
          </mesh>
          <mesh material={dark} position={[s * 0.2, -0.28, 1.5]} scale={[1.1, 0.7, 0.5]}>
            <sphereGeometry args={[0.07, 10, 8]} />
          </mesh>
          <mesh
            material={face}
            position={[s * 0.98, -0.34, 0.1]}
            rotation={[0.2, 0, s * -0.95]}
            scale={[0.3, 0.62, 0.16]}
            castShadow
          >
            <sphereGeometry args={[0.72, 12, 10]} />
          </mesh>
        </group>
      ))}
      <mesh material={dark} position={[0, -0.58, 1.34]} rotation={[0.35, 0, Math.PI / 2]}>
        <torusGeometry args={[0.3, 0.028, 6, 18, Math.PI]} />
      </mesh>
      {horns.map((g, i) => (
        <mesh key={i} geometry={g} material={horn} castShadow />
      ))}
    </group>
  )
}

/** A short mast stepped through the quarterdeck, with one small square sail. */
function AftMast({ z, spar, sail }: { z: number; spar: Material; sail: Material }) {
  const heel = LEVEL.quarter
  const height = 13.5
  const yard = heel + 11.6
  const cloth = useMemo(
    () =>
      buildSail({
        z: z + 0.42,
        top: yard - 0.1,
        bottom: heel + 4.2,
        head: 3.1,
        foot: 3.7,
        belly: 0.8,
      }),
    [z, yard, heel],
  )
  useEffect(() => () => cloth.dispose(), [cloth])
  return (
    <>
      <mesh material={spar} position={[0, heel + height / 2, z]} castShadow>
        <cylinderGeometry args={[0.14, 0.28, height, 10]} />
      </mesh>
      <mesh material={spar} position={[0, yard, z + 0.3]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.07, 0.13, 7, 8]} />
      </mesh>
      <mesh geometry={cloth} material={sail} castShadow />
    </>
  )
}

export function GoingMerry({
  position = [0, 0, 0],
  rotation = [0, 0, 0],
  seed = 7,
  length = 30,
  beam = 9.5,
  guns = 2,
  gangway = 'none',
  furnish = false,
  lanterns = false,
  collider = true,
  hullColor = '#d4a866',
  bandColor = '#f2e8d2',
  deckColor = '#c49a63',
  sailColor = '#f6f1e4',
  flagColor = '#141414',
  fleeceColor = '#f7f2e6',
  hornColor = '#dcae4e',
  emblemColor = '#17171a',
  hatColor = '#e6c775',
  hatBandColor = '#c22a20',
  ...ship
}: GoingMerryProps) {
  const { unit: U, palette } = useWorld()
  const m = useMaterials({
    sail: { color: sailColor, roughness: 0.95, side: DoubleSide },
    paint: { color: '#ffffff', vertexColors: true, roughness: 0.95, side: DoubleSide },
    spar: { color: palette.woodDark, roughness: 0.75 },
    wood: { color: hullColor, roughness: 0.8, side: DoubleSide },
    fleece: { color: fleeceColor, roughness: 1, flatShading: true },
    face: { color: fleeceColor, roughness: 0.8 },
    horn: { color: hornColor, roughness: 0.55 },
    dark: { color: '#17130f', roughness: 0.4 },
  })

  const { main, aftZ, stem } = useMemo(() => {
    const shape = shipShape(length, beam)
    const lay = shipLayout(shape)
    const mast = rigLayout(lay, 1).masts[0]
    // Aft of where `Ship` puts the wheel with one mast, leaving the helmsman room to stand.
    return { main: mast, aftZ: lay.zQ - 5.6, stem: bowZ(shape, LEVEL.fore) }
  }, [length, beam])

  const root = useRef<Group>(null)
  useEffect(() => {
    if (root.current) dropBowsprit(root.current, stem)
  }, [stem])

  const { cloth, emblem } = useMemo(() => {
    const [course, top] = main.yards
    const cut: SailCut = {
      z: main.z + main.r + 0.25,
      top: top.y,
      bottom: LEVEL.main + 4.2,
      head: top.half * 0.96,
      foot: course.half * 1.02,
      belly: 1.9,
    }
    return {
      cloth: buildSail(cut),
      emblem: buildEmblem(
        cut,
        new Color(emblemColor),
        new Color(sailColor),
        new Color(hatColor),
        new Color(hatBandColor),
        (cut.top - cut.bottom) * 0.34,
      ),
    }
  }, [main, emblemColor, sailColor, hatColor, hatBandColor])
  useEffect(
    () => () => {
      cloth.dispose()
      emblem.dispose()
    },
    [cloth, emblem],
  )

  return (
    <group ref={root} position={position} rotation={rotation}>
      <Ship
        seed={seed}
        length={length}
        beam={beam}
        masts={1}
        sails="none"
        guns={guns}
        gangway={gangway}
        furnish={furnish}
        lanterns={lanterns}
        collider={collider}
        hullColor={hullColor}
        bandColor={bandColor}
        deckColor={deckColor}
        sailColor={sailColor}
        flagColor={flagColor}
        {...ship}
      />
      <group scale={U}>
        <mesh geometry={cloth} material={m.sail} castShadow receiveShadow />
        <mesh geometry={emblem} material={m.paint} />
        <mesh material={m.wood} position={[0, main.cross + 0.5, main.z]} castShadow>
          <cylinderGeometry args={[1, 0.86, 1.2, 14, 1, true]} />
        </mesh>
        <mesh
          material={m.spar}
          position={[0, main.cross + 1.1, main.z]}
          rotation={[Math.PI / 2, 0, 0]}
        >
          <torusGeometry args={[1, 0.07, 6, 18]} />
        </mesh>
        <AftMast z={aftZ} spar={m.spar} sail={m.sail} />
        {collider && (
          <RigidBody type="fixed" colliders={false}>
            <CylinderCollider args={[3, 0.3]} position={[0, LEVEL.quarter + 3, aftZ]} />
            {/* The ram: a round head with a flat crown to stand on, in reach from the rail. */}
            <BallCollider args={[1.35]} position={[0, RAM_Y, stem + 1.5]} />
            <CuboidCollider
              args={[0.8, 0.08, 1]}
              position={[0, LEVEL.fore + 0.02, stem + 1.05]}
            />
          </RigidBody>
        )}
        <RamHead
          position={[0, RAM_Y, stem + 1.5]}
          fleece={m.fleece}
          face={m.face}
          horn={m.horn}
          dark={m.dark}
        />
      </group>
    </group>
  )
}
