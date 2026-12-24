// What the sync command writes and the pages of /next read.
import type { Status } from '../next/api.js'
import type { Fingerprint, Kind, Timing } from '../next/core.js'

/** The official version a change was made on. `text` says which one, whatever its commit is called. */
export type Base = Timing & {
  file: string
  commit: string
  date: string
  by: string
  timing: Kind
  text: string
}
/** What lists show. */
export type Brief = {
  id: string
  chapter: string
  rooms: string[]
  /** Which of several changes in the same room. */
  part?: string
  /** How far into the chapter it is, to list places in the order they are played. */
  order: number
  frames: number
  status: Status
  how: string
  by: string[]
  date: string
  base: Base
  /** The rooms it changes: their keys on the official version, and ours. */
  before: Fingerprint[]
  after?: Fingerprint[]
  /** Works without any other change. null: never tried on its own. */
  alone?: boolean | null
  with?: string[]
  gap?: string
  gap_size?: number
}
export type Block = { room: string; file: string; from: number; to: number; old: string[]; new: string[] }
export type Detail = {
  detail?: string
  /** The numbered flag it is near, in the rooms of the summit that have several. */
  flag?: string
  alone_note?: string
  /** Changes that were in the file when it passed, for one that never ran alone. */
  checked_with?: string[]
  checks?: { simulator: string; game: string }
  blocks?: Block[]
  /** Where each room sits in the base: file, first line after the label, number of lines. */
  places: Record<string, [file: string, line: number, length: number]>
  /** Which line of our room the change starts on. */
  starts?: Record<string, number>
  /** `needs`: official files it reads, to be put beside it. */
  download?: Timing & { sha: string; name: string; needs: string[]; replayed: 'game' | 'simulator' | null }
  tried?: string[]
  sure?: string
}
export type Entry = Brief & Detail
export type Ours = Timing & {
  name: string
  sha: string
  timing: Kind
  date: string
  by: string
  sig: string
  /** Rooms as this file plays them. */
  rooms: Fingerprint[]
  /** Official files it still reads. They are taken from the official version it was made on. */
  reads: string[]
  base: Pick<Base, 'commit' | 'date' | 'text'> & { sig: string }
  simulator: string | null
  game: string | null
  failed?: boolean
}
export type Chapter = {
  id: string
  ours: Ours[]
  /** The official version we played in the real game, and how that went. */
  tested: { sig: string; date: string; failed?: boolean; note?: string }
  /** Commands its official files use. */
  commands: string[]
}
export type TrackInfo = {
  /** Fingerprint of the exported route and maps, and of the way they were cut. */
  made: string
  source: 'official' | 'atelier'
  commit?: string
  frames: number
  /** The piece for each room label of the file, */
  labels: Record<string, number>
  /** and the name the game has for the room of each piece. */
  rooms: string[]
  /** Rooms that are played but not in the route. */
  without: string[]
}
