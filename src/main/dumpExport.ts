import { spawn } from "child_process";
import { promises as fsp } from "fs";
import { basename, dirname, join, relative, sep } from "path";
import type { Dump, Job } from "../shared/types";
import { DUMP_NAME_RE, runJob, setJobProgress, tarBinary } from "./library";
import { shortId } from "./util";

/**
 * The 7z settings that came out smallest for robot dumps with the bsdtar (libarchive) that Windows
 * and macOS bundle: LZMA2 at level 9 (64 MB dictionary) in one solid block. On a 356 MB dump:
 * LZMA2 81.0 MB, PPMd 83.8 MB. Files go in byte for byte: the rotated *_gz logs stay gzip, because
 * the skill's scripts and Quicktron's tools read them as .gz.
 */
const SEVEN_ZIP_OPTIONS = ['7zip:compression=lzma2', '7zip:compression-level=9']

/**
 * The archive's file name: the name of the folder that carries the robot's IP and collection time
 * (the dump folder, or one of the two above it, as the library reads them), so the IP comes back
 * when the archive is added to a library again.
 */
export function archiveName(dump: Dump): string {
  let probe = dump.path
  for (let i = 0; i < 3; i++) {
    if (DUMP_NAME_RE.test(basename(probe))) return `${basename(probe)}.7z`
    probe = dirname(probe)
  }
  return `${dump.name}.7z`
}

/** Every file under `root` with its size, keyed by its path in the archive ('<root name>/a/b'). */
async function fileSizes(root: string): Promise<Map<string, number>> {
  const sizes = new Map<string, number>()
  const top = dirname(root)
  for (const e of await fsp.readdir(root, { recursive: true, withFileTypes: true })) {
    if (!e.isFile()) continue
    const p = join(e.parentPath, e.name)
    const st = await fsp.stat(p).catch(() => null)
    if (st) sizes.set(relative(top, p).split(sep).join('/'), st.size)
  }
  return sizes
}

function formatBytes(n: number): string {
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  if (n < 1024 * 1024 * 1024) return `${(n / 1024 / 1024).toFixed(1)} MB`
  return `${(n / 1024 / 1024 / 1024).toFixed(2)} GB`
}

/** Runs bsdtar writing the 7z, reporting progress by the bytes of the files it has added. */
function writeSevenZip(
  dumpPath: string,
  out: string,
  sizes: Map<string, number>,
  job: Job,
  signal: AbortSignal
): Promise<void> {
  const total = [...sizes.values()].reduce((a, b) => a + b, 0) || 1
  const args = [
    '--format',
    '7zip',
    '--options',
    SEVEN_ZIP_OPTIONS.join(','),
    '-cvf',
    out,
    '-C',
    dirname(dumpPath),
    basename(dumpPath)
  ]
  return new Promise<void>((resolve, reject) => {
    const p = spawn(tarBinary(), args, { windowsHide: true, signal })
    let done = 0
    let partial = ''
    let err = ''
    // -v prints "a <path>" on stderr once each entry is in; other lines are warnings and errors
    p.stderr.on('data', (b: Buffer) => {
      const lines = (partial + b.toString()).split(/\r?\n/)
      partial = lines.pop() ?? ''
      for (const line of lines) {
        if (line.startsWith('a ')) {
          done += sizes.get(line.slice(2).replace(/\\/g, '/')) ?? 0
          setJobProgress(job, Math.min(0.99, done / total))
        } else if (line.trim()) err = (err + line + '\n').slice(-4000)
      }
    })
    p.on('error', reject)
    p.on('close', (code) =>
      code === 0 ? resolve() : reject(new Error(err.trim() || `tar exited with ${code}`))
    )
  })
}

/**
 * Exports a dump folder as a .7z at `dest`, as a cancellable job. The archive holds the dump folder
 * itself, so adding it to a library again finds the same dump. It is written beside `dest` under a
 * temporary name and renamed when complete, so `dest` is never a partial archive.
 */
export function exportDump(dump: Dump, dest: string): Promise<Job> {
  return runJob(
    'export',
    `Exporting ${basename(dest)}`,
    async (job, signal) => {
      const sizes = await fileSizes(dump.path)
      if (!sizes.size) throw new Error(`No files in ${dump.path}`)
      const tmp = `${dest}.${shortId()}.part`
      try {
        await writeSevenZip(dump.path, tmp, sizes, job, signal)
        await fsp.rename(tmp, dest)
      } finally {
        // a tar just killed (cancel) can hold the file for a moment on Windows
        await fsp.rm(tmp, { force: true, maxRetries: 5, retryDelay: 200 }).catch(() => undefined)
      }
      const input = [...sizes.values()].reduce((a, b) => a + b, 0)
      const { size } = await fsp.stat(dest)
      job.label = `Exported ${basename(dest)}: ${formatBytes(size)} from ${formatBytes(input)}`
      job.outputPath = dest
    },
    { cancellable: true }
  )
}
