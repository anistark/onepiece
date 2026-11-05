import type { WorldComponentProps } from '@runek/core'
import { useState } from 'react'
import { GoingMerry } from '../GoingMerry'
import { getFleet } from './store'

export interface OffingProps extends WorldComponentProps {
  /** Where she lies until she's first sailed, as `[x, z, yaw]` in the East Blue's frame: the same
   *  place as `shipPosition` and `shipRotation` on its `Helm`. */
  anchor: [number, number, number]
  /** Added to an East Blue position to give the same spot in this island's frame, as `[x, z]`.
   *  It lines the two ports up, so she bears and lies at the distance she really does. */
  offset: [number, number]
  /** The north-south span of clear water here, as `[min, max]`. The sea world's coast sits well
   *  past its docks and an island's starts at them, so a straight offset can land her ashore. */
  zRange: [number, number]
}

/**
 * The ship as seen from an island. Each island is its own world, so she has to be shown in it:
 * this reads where she was left in the East Blue and puts her in the same spot offshore, a sail
 * on the horizon if she's far off and right there in the bay if you've just stepped ashore from
 * her. She's scenery here, with no colliders: you board her from the sea.
 */
export function Offing({ anchor, offset, zRange }: OffingProps) {
  const [at] = useState(() => {
    const ship = getFleet()?.ship
    const [x, z, yaw] = ship ? [ship.x, ship.z, ship.yaw] : anchor
    return { x: x + offset[0], z: Math.min(zRange[1], Math.max(zRange[0], z + offset[1])), yaw }
  })
  return <GoingMerry collider={false} position={[at.x, 0, at.z]} rotation={[0, at.yaw, 0]} />
}
