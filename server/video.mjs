import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import sharp from 'sharp'
import { fail } from './validation.mjs'

export const videoLimit = 100 * 1024 ** 2
export const videoType = 'application/x-ourmemory-video'
const run = promisify(execFile)
let converting = false

export async function processVideo(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16 || buffer.toString('ascii', 4, 8) !== 'ftyp') {
    fail(415, '请选择 MP4 或 MOV 视频。')
  }
  if (converting) fail(503, '另一段视频正在处理，请稍后重试。')
  converting = true
  let directory
  try {
    directory = await mkdtemp(join(tmpdir(), 'ourmemory-video-'))
    const input = join(directory, 'input.mov')
    const output = join(directory, 'output.mp4')
    const poster = join(directory, 'poster.png')
    await writeFile(input, buffer)
    const ffmpeg = (args) => run(process.env.FFMPEG || 'ffmpeg',
      ['-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe', ...args],
      { windowsHide: true, timeout: 150_000, maxBuffer: 100_000 })
    await ffmpeg([
      '-f', 'mov', '-i', input, '-map', '0:v:0', '-map', '0:a:0?', '-map_metadata', '-1', '-map_chapters', '-1',
      '-vf', "scale=w='min(1920,iw)':h='min(1920,ih)':force_original_aspect_ratio=decrease:force_divisible_by=2",
      '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-threads', '2',
      '-c:a', 'aac', '-movflags', '+faststart', '-fs', String(videoLimit + 1024 ** 2), output,
    ])
    if ((await stat(output)).size > videoLimit) fail(413, '处理后的视频超过 100 MiB。')
    await ffmpeg(['-i', output, '-frames:v', '1', '-threads', '1', poster])
    const image = sharp(poster)
    const { width, height } = await image.metadata()
    const thumb = await image.resize({ width: 720, height: 720, fit: 'inside', withoutEnlargement: true }).webp({ quality: 83 }).toBuffer()
    return { bytes: await readFile(output), thumb, width, height }
  } catch (error) {
    if (error.statusCode) throw error
    if (error.code === 'ENOENT') fail(503, '当前环境缺少 FFmpeg，请通过项目容器上传。')
    fail(422, '视频无法读取，或处理时间超过限制。')
  } finally {
    try { if (directory) await rm(directory, { recursive: true, force: true }) }
    finally { converting = false }
  }
}

export function videoRange(header, size) {
  if (!header) return null
  const match = /^bytes=(\d*)-(\d*)$/.exec(header)
  if (!match || (!match[1] && !match[2])) return false
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
  return Number.isSafeInteger(start) && Number.isSafeInteger(end) && start <= end
    ? { start, end: Math.min(end, start + 4 * 1024 ** 2 - 1) }
    : false
}
