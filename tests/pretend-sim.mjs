// Stands in for the simulator in the tests. It speaks the same way and knows nothing of the game: whoever
// presses a key goes one step on in that frame, V is deadly, Down and Jump leave the level, and behind the
// last step it is over. A state says how many steps each room has, or that the program should misbehave.
import { readFileSync } from 'node:fs'
import { createInterface } from 'node:readline'

// It must not learn what only the server knows.
if (process.env.DATABASE_URL || process.argv[2] !== 'serve') process.exit(3)
const say = (answer) => process.stdout.write(JSON.stringify(answer) + '\n')
let state
function play({ inputs, set_clock: at }) {
  const { rooms, end = 'complete', clock = 0, trap } = state
  const steps = rooms.reduce((n, r) => n + r[1], 0)
  const start = at?.TimeActive ?? clock
  const events = []
  let [frame, step, inside, before] = [0, 0, 0, 0]
  const enter = () => {
    while (step >= before + rooms[inside][1] && rooms[inside + 1]) {
      before += rooms[inside++][1]
      events.push([frame, 'entered', rooms[inside][0]])
      // Something that is only there at every other moment.
      if (rooms[inside][0] === trap && Math.round((start - clock) * 60 + frame) % 2)
        events.push([frame, 'death', null])
    }
  }
  const finish = (stop, detail) => ({
    ok: true,
    stop,
    detail,
    room: rooms[inside][0],
    count: frame,
    time: frame * 170000,
    events,
    clock: { TimeActive: start + frame / 60, RawTimeActive: start + frame / 60 },
  })
  for (const line of inputs) {
    const [n, ...keys] = line.split(',')
    for (let i = 0; i < +n; i++) {
      if (keys.includes('V')) events.push([frame, 'death', null])
      if (keys.includes('D') && keys.includes('J')) events.push([frame, 'save_quit', null])
      frame++
      if (keys.length) step++
      if (step >= steps) return finish(end, null)
      enter()
    }
  }
  return finish('done', null)
}
createInterface({ input: process.stdin })
  .on('line', (line) => {
    const asked = JSON.parse(line)
    if (asked.state) {
      state = JSON.parse(readFileSync(asked.state, 'utf8'))
      if (state.does === 'nothing') return
      if (state.does === 'leave') process.exit(1)
      if (state.does === 'complain') {
        process.stderr.write('x: error while loading shared libraries: libnothing.so.1: cannot open it\n')
        process.exit(127)
      }
      if (state.does === 'shout') return process.stdout.write('PRETEND '.repeat(1e6))
      return say({ ok: true, info: { room: state.rooms[0][0], frame: 0 } })
    }
    say(play(asked))
  })
  .on('close', () => process.exit(0))
