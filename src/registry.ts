// Name → component map for data-driven rendering (the *.world.json files).
// The components themselves are copy-first Runek source under src/runek; they
// import the runtime from the `@runek/core` npm package. See `just vendor` to
// refresh them from the registry.
import type { ComponentRegistry, CompositeDef } from '@runek/core'
import { Arch } from './runek/Arch'
import { Barrel } from './runek/Barrel'
import { Bed } from './runek/Bed'
import { Bench } from './runek/Bench'
import { Birds } from './runek/Birds'
import { Book } from './runek/Book'
import { Bookshelf } from './runek/Bookshelf'
import { Bridge } from './runek/Bridge'
import { Bush } from './runek/Bush'
import { Campfire } from './runek/Campfire'
import { Chandelier } from './runek/Chandelier'
import { Chair } from './runek/Chair'
import { Cliff } from './runek/Cliff'
import { Clock } from './runek/Clock'
import { Clouds } from './runek/Clouds'
import { Compass } from './runek/Compass'
import { Counter } from './runek/Counter'
import { Crate } from './runek/Crate'
import houseComposite from './runek/composites/house.json'
import roomComposite from './runek/composites/room.json'
import { Dock } from './runek/Dock'
import { Door } from './runek/Door'
import { Fence } from './runek/Fence'
import { Flag } from './runek/Flag'
import { Floor } from './runek/Floor'
import { Flowers } from './runek/Flowers'
import { Fountain } from './runek/Fountain'
import { Grass } from './runek/Grass'
import { Hedge } from './runek/Hedge'
import { Hut } from './runek/Hut'
import { Interactable } from './runek/Interactable'
import { Ladder } from './runek/Ladder'
import { Lake } from './runek/Lake'
import { Lamp } from './runek/Lamp'
import { Level } from './runek/Level'
import { LightRig } from './runek/LightRig'
import { Ocean } from './runek/Ocean'
import { Palm } from './runek/Palm'
import { Path } from './runek/Path'
import { Person } from './runek/Person'
import { Pillar } from './runek/Pillar'
import { Plant } from './runek/Plant'
import { Player } from './runek/Player'
import { Road } from './runek/Road'
import { Rocks } from './runek/Rocks'
import { Roof } from './runek/Roof'
import { Rug } from './runek/Rug'
import { Sailboat } from './runek/Sailboat'
import { Shelf } from './runek/Shelf'
import { Ship } from './runek/Ship'
import { Shore } from './runek/Shore'
import { Sign } from './runek/Sign'
import { Signpost } from './runek/Signpost'
import { Sky } from './runek/Sky'
import { Staircase } from './runek/Staircase'
import { Stool } from './runek/Stool'
import { Tableware } from './runek/Tableware'
import { Table } from './runek/Table'
import { Tent } from './runek/Tent'
import { Terrain } from './runek/Terrain'
import { TikiTorch } from './runek/TikiTorch'
import { Trees } from './runek/Trees'
import { Wall } from './runek/Wall'
import { Well } from './runek/Well'
import { Windmill } from './runek/Windmill'
import { Window } from './runek/Window'
// App-owned traversal glue (not vendored): the two vessels at sea, the ship as seen from the
// islands, and the port travel zones.
// One Piece travels by boarding boats and landing at ports — no portals. (The Signpost and
// Sailboat are generic Runek components, vendored above.)
import { Helm } from './voyage/Helm'
import { Offing } from './voyage/Offing'
import { TravelZone } from './voyage/TravelZone'
// App-owned avatar visual (not vendored): the straw-hat silhouette stays in this repo.
import { StrawHatFigure } from './StrawHatFigure'
// App-owned world set pieces (not vendored): the skull-island landmark stays here (its
// identity is this app's, not a generic primitive); the Torch is an upstream candidate
// once its design settles. GoingMerry dresses the generic vendored Ship, and that dressing
// stays here for the same reason.
import { GoingMerry } from './GoingMerry'
import { Hud } from './Hud'
import { SkullRock } from './SkullRock'
import { Torch } from './Torch'

export const registry: ComponentRegistry = {
  Arch,
  Barrel,
  Bed,
  Bench,
  Birds,
  Book,
  Bookshelf,
  Bridge,
  Bush,
  Campfire,
  Chandelier,
  Chair,
  Cliff,
  Clock,
  Clouds,
  Compass,
  Counter,
  Crate,
  Dock,
  Door,
  Fence,
  Flag,
  Floor,
  Flowers,
  Fountain,
  GoingMerry,
  Grass,
  Hedge,
  Helm,
  // Composites: data-only arrangements of parts, expanded by the renderer.
  House: houseComposite as unknown as CompositeDef,
  Hud,
  Hut,
  Interactable,
  Ladder,
  Lake,
  Lamp,
  Level,
  LightRig,
  Ocean,
  Offing,
  Palm,
  Path,
  Person,
  Pillar,
  Plant,
  Player,
  Road,
  Rocks,
  Roof,
  Room: roomComposite as unknown as CompositeDef,
  Rug,
  Sailboat,
  Shelf,
  Ship,
  Shore,
  Sign,
  Signpost,
  SkullRock,
  Sky,
  Staircase,
  Stool,
  StrawHatFigure,
  Tableware,
  Table,
  Tent,
  Torch,
  Terrain,
  TikiTorch,
  TravelZone,
  Trees,
  Wall,
  Well,
  Windmill,
  Window,
}
