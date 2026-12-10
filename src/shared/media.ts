// Photos and videos attached to a log dump: the files in its media folder (DUMP_MEDIA_DIR), added
// on this computer (the dump panel) or taken and uploaded with FloorPilot through the phone link.

/** The folder inside a dump that holds its photos and videos. Not a name robots give their logs. */
export const DUMP_MEDIA_DIR = '_media'

export type DumpMediaKind = 'photo' | 'video'

export interface DumpMedia {
  /** File name in the dump's media folder. */
  name: string
  kind: DumpMediaKind
  /** Bytes. */
  size: number
  /**
   * When it was taken, ISO: the file's modified time. Files added here keep theirs; an upload from
   * the phone gets the time it was taken, on the phone's clock.
   */
  takenAt: string
  /** Where it is on this computer. */
  path: string
}

const PHOTO = new Set(['jpg', 'jpeg', 'png', 'heic', 'heif', 'webp', 'gif', 'bmp', 'avif'])
const VIDEO = new Set(['mp4', 'mov', 'm4v', 'webm', '3gp', 'mkv', 'avi'])

/** The extensions taken as photos and videos (lower case, without the dot), for file dialogs. */
export const PHOTO_EXTENSIONS = [...PHOTO]
export const VIDEO_EXTENSIONS = [...VIDEO]

/** Photo, video, or null for any other file (by its extension). */
export function mediaKind(name: string): DumpMediaKind | null {
  const ext = /\.([^./\\]+)$/.exec(name)?.[1]?.toLowerCase() ?? ''
  return PHOTO.has(ext) ? 'photo' : VIDEO.has(ext) ? 'video' : null
}

/** The URL scheme src/main/media.ts serves dumps' photos and videos on. */
export const MEDIA_SCHEME = 'rla-media'

/** The app's own URL of a dump's photo or video (src/main/media.ts serves it), or of its thumbnail. */
export function mediaUrl(dumpId: string, name: string, thumb?: boolean): string {
  return `${MEDIA_SCHEME}://${dumpId}/${encodeURIComponent(name)}${thumb ? '?thumb=1' : ''}`
}
