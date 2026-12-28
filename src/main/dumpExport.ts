import { spawn } from "child_process";
import { promises as fsp } from "fs";
import { basename, dirname, join, relative, sep } from "path";
import type { Dump, ExportFormat, Job } from "../shared/types";
import { t } from "../shared/i18n";
import { DUMP_NAME_RE, runJob, setJobProgress, tarBinary } from "./library";
import { exists, formatBytes, shortId } from "./util";

/**
 * How bsdtar (the libarchive tar that Windows and macOS bundle) writes each format. Files go in byte
 * for byte either way: the rotated *_gz logs stay gzip, because the skill's scripts and Quicktron's
 * tools read them as .gz.
 *
 * tar.gz: gzip at its default level, the format VOS downloads logs in. A 270 MB dump took 3 s
 * (71 MB), a 2.5 GB one 13 s (184 MB; the archive VOS had sent of it was 179 MB).
 *
 * 7z: the settings that came out smallest for robot dumps, LZMA2 at level 9 (64 MB dictionary) in
 * one solid block. On a 356 MB dump: LZMA2 81.0 MB, PPMd 83.8 MB. It runs at about 5 MB/s on one
 * core: the 270 MB dump took 53 s (61 MB), so a 2.5 GB one takes minutes.
 */
const FORMAT_ARGS: Record<ExportFormat, string[]> = {
  'tar.gz': ['-czvf'],
  '7z': ['--format', '7zip', '--options', '7zip:compression=lzma2,7zip:compression-level=9', '-cvf']
}

/**
 * The archive's file name: the name of the folder that carries the robot's IP and collection time
 * (the dump folder, or one of the two above it, as the library reads them), so the IP comes back
 * when the archive is added to a library again.
 */
export function archiveName(dump: Dump, format: ExportFormat): string {
  let probe = dump.path
  for (let i = 0; i < 3; i++) {
    if (DUMP_NAME_RE.test(basename(probe))) return `${basename(probe)}.${format}`
    probe = dirname(probe)
  }
  return `${dump.name}.${format}`
}

/**
 * `file` as the save dialog gave it, ending in the format's extension so the library reads it as an
 * archive again. The dialog filters tar.gz by its last extension, so a name typed as "x" comes back
 * as "x.gz": that becomes "x.tar.gz". A name changed here is numbered ("x (1).tar.gz") when it is
 * taken, as the dialog asked about overwriting the name it had, not this one.
 */
export async function exportPath(file: string, format: ExportFormat): Promise<string> {
  const ext = format === '7z' ? /\.7z$/i : /\.(tar\.gz|tgz)$/i
  if (ext.test(file)) return file
  const stem = format === '7z' ? file : file.replace(/\.gz$/i, '')
  for (let i = 0; ; i++) {
    const p = `${stem}${i ? ` (${i})` : ''}.${format}`
    if (!(await exists(p))) return p
  }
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

/** Runs bsdtar writing the archive, reporting progress by the bytes of the files it has added. */
function writeArchive(
  dumpPath: string,
  out: string,
  format: ExportFormat,
  sizes: Map<string, number>,
  job: Job,
  signal: AbortSignal
): Promise<void> {
  const total = [...sizes.values()].reduce((a, b) => a + b, 0) || 1
  const args = [...FORMAT_ARGS[format], out, '-C', dirname(dumpPath), basename(dumpPath)]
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
 * Exports a dump folder as a .tar.gz or .7z at `dest`, as a cancellable job. The archive holds the
 * dump folder itself, so adding it to a library again finds the same dump. It is written beside
 * `dest` under a temporary name and renamed when complete, so `dest` is never a partial archive.
 */
export function exportDump(dump: Dump, dest: string, format: ExportFormat): Promise<Job> {
  return runJob(
    'export',
    t('Exporting {name}', { name: basename(dest) }),
    async (job, signal) => {
      const sizes = await fileSizes(dump.path)
      if (!sizes.size) throw new Error(`No files in ${dump.path}`)
      const tmp = `${dest}.${shortId()}.part`
      try {
        await writeArchive(dump.path, tmp, format, sizes, job, signal)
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
