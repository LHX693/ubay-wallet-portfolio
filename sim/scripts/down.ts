/** pnpm sim:down — stop the anvil and Alto processes started by sim:up. */
import { existsSync } from "node:fs"
import { STATE_FILE, readState, writeState } from "../src/state.ts"

function stop(name: string, pid?: number) {
    if (!pid) return
    for (const target of [-pid, pid]) {
        try {
            process.kill(target, "SIGTERM") // negative pid = whole process group (detached)
            console.log(`stopped ${name} (pid ${pid})`)
            return
        } catch {}
    }
    console.log(`${name} (pid ${pid}) was not running`)
}

if (!existsSync(STATE_FILE)) {
    console.log("no sim state; nothing to stop")
} else {
    const s = readState()
    stop("alto", s.pids.alto)
    stop("anvil", s.pids.anvil)
    s.running = false
    s.pids = {}
    writeState(s)
}
