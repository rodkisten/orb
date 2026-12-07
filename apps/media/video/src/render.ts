import { spawn } from 'node:child_process';
import { mkdtemp, stat, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { S3Client, GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createReadStream, createWriteStream } from 'node:fs';

const keyPattern = /^[a-zA-Z0-9][a-zA-Z0-9/_ .-]{0,500}$/;
export function validateKey(key: string): string {
  if (!keyPattern.test(key) || key.split('/').some(p => p === '..' || p === '.')) {
    throw new Error('Invalid media object key');
  }
  return key;
}
export function filterGraph(): string {
  return 'scale=720:1280:force_original_aspect_ratio=decrease,' +
    'pad=720:1280:(ow-iw)/2:(oh-ih)/2:color=black,setsar=1';
}
function runFFmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', ['-hide_banner', '-nostdin', '-y', ...args], { stdio: ['ignore', 'ignore', 'pipe'] });
    let errors = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 300000);
    child.once('close', () => clearTimeout(timer));
    child.once('error', () => clearTimeout(timer));
    child.stderr.on('data', chunk => { errors = (errors + String(chunk)).slice(-8192); });
    child.once('error', reject);
    child.once('close', code => code === 0 ? resolve() : reject(new Error('FFmpeg failed: ' + errors)));
  });
}
async function main(): Promise<void> {
  const endpoint = process.env.R2_ENDPOINT;
  const bucket = process.env.R2_BUCKET;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;
  const inputKey = validateKey(process.env.MEDIA_INPUT_KEY || '');
  const outputKey = validateKey(process.env.MEDIA_OUTPUT_KEY || '');
  if (!endpoint || !bucket || !accessKeyId || !secretAccessKey || inputKey === outputKey) {
    throw new Error('Missing R2 configuration or output key equals input key');
  }
  const parsed = new URL(endpoint);
  if (parsed.protocol !== 'https:') throw new Error('R2 endpoint must use HTTPS');
  const mode = process.env.MEDIA_MODE || "story";
  if (!["story", "thumbnail"].includes(mode)) throw new Error("Invalid media mode");
  const seconds = Number(process.env.MEDIA_FRAME_SECONDS ?? "0");
  if (!Number.isFinite(seconds) || seconds < 0 || seconds > 3600) {
    throw new Error("Invalid frame timestamp");
  }
  const thumbnail = mode === "thumbnail";
  const watermark = (process.env.MEDIA_WATERMARK || '').slice(0, 120);
  const client = new S3Client({
    region: 'auto', endpoint, forcePathStyle: true,
    credentials: { accessKeyId, secretAccessKey },
  });
  const directory = await mkdtemp(join(tmpdir(), 'orb-media-'));
  try {
    const source = join(directory, 'source');
    const target = join(directory, thumbnail ? "thumbnail.jpg" : "story.mp4");
    const response = await client.send(new GetObjectCommand({ Bucket: bucket, Key: inputKey }));
    if (!response.Body) throw new Error('Source object is empty');
    const limit = 200 * 1024 * 1024;
    if ((response.ContentLength ?? 0) > limit) {
      (response.Body as Readable).destroy();
      throw new Error("Source exceeds 200 MiB");
    }
    let size = 0;
    await pipeline(response.Body as Readable, new Transform({
      transform(chunk, _encoding, callback) {
        size += chunk.length;
        callback(size > limit ? new Error("Source exceeds 200 MiB") : null, chunk);
      },
    }), createWriteStream(source), { signal: AbortSignal.timeout(120000) });
    let vf = filterGraph();
    if (watermark) {
      const label = join(directory, 'watermark.txt');
      await writeFile(label, watermark, 'utf8');
      vf += ",drawtext=textfile=" + label + ":fontcolor=white:fontsize=26:" +
        "box=1:boxcolor=black@0.45:boxborderw=10:x=24:y=h-th-40";
    }
    if (thumbnail) {
      await runFFmpeg([
        "-protocol_whitelist", "file,pipe", "-ss", String(seconds),
        "-i", source, "-map", "0:v:0", "-frames:v", "1", "-an",
        "-vf", "scale=640:360:force_original_aspect_ratio=decrease:force_divisible_by=2",
        "-q:v", "3", target,
      ]);
    } else await runFFmpeg([
      '-protocol_whitelist', 'file,pipe', '-i', source, '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', vf, '-c:v', 'libx264', '-preset', 'medium', '-crf', '22',
      '-pix_fmt', 'yuv420p', '-r', '30',
      '-c:a', 'aac', '-b:a', '160k', '-ar', '48000',
      '-af', 'loudnorm=I=-16:TP=-1.5:LRA=11',
      '-movflags', '+faststart', target,
    ]);
    const output = await stat(target);
    const outputLimit = thumbnail ? 2 * 1024 * 1024 : limit;
    if (!output.size || output.size > outputLimit) throw new Error("Invalid output size");
    await client.send(new PutObjectCommand({
      Bucket: bucket, Key: outputKey,
      ContentType: thumbnail ? "image/jpeg" : "video/mp4",
      ContentLength: output.size,
      Body: createReadStream(target),
    }), { abortSignal: AbortSignal.timeout(120000) });
    process.stdout.write(JSON.stringify({ status: 'ok', outputKey }) + '\n');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}
// Importing render helpers in node --test must never start the worker.
// Execute only when this file is the Node.js entrypoint.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error); process.exitCode = 1; });
}
