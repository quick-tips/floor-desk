// The tar that Windows and macOS bundle (bsdtar), which reads .tar.gz, .zip and .7z, and writes
// .tar.gz and .7z.

import { spawn } from "child_process";
import { promises as fsp } from "fs";
import { join } from "path";

/** Its full path: another tar on PATH (GNU tar, which comes with Git) does not read them all. */
const tarBinary = (): string =>
  process.platform === 'win32'
    ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe')
    : '/usr/bin/tar'

/**
 * Runs tar to its end; rejects with what it printed when it fails. With -v it names each entry as it
 * writes it, which goes to `onEntry`. Aborting `signal` stops it.
 */
export function runTar(
  args: string[],
  opts: { signal?: AbortSignal; onEntry?: (path: string) => void } = {}
): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn(tarBinary(), args, { windowsHide: true, signal: opts.signal })
    let partial = ''
    let problems = ''
    // on stderr: "a <path>" for each entry written, otherwise warnings and errors
    const read = (line: string): void => {
      if (opts.onEntry && line.startsWith('a ')) opts.onEntry(line.slice(2))
      else if (line.trim()) problems = `${problems}${line}\n`.slice(-4000)
    }
    p.stderr.on('data', (b: Buffer) => {
      const lines = (partial + b.toString()).split(/\r?\n/)
      partial = lines.pop() ?? ''
      lines.forEach(read)
    })
    p.on('error', reject)
    p.on('close', (code) => {
      read(partial)
      if (code === 0) resolve()
      else reject(new Error(problems.trim() || `tar exited with ${code}`))
    })
  })
}

/** Extracts an archive into `dest`, made if it is missing. */
export async function extractArchive(archive: string, dest: string): Promise<void> {
  await fsp.mkdir(dest, { recursive: true })
  await runTar(['-xf', archive, '-C', dest])
}
