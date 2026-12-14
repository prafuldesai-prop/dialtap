/**
 * Call recording: both streams as one stereo Opus file (left = rep, right = customer) in an Ogg
 * container, encoded live with the WebView's built-in Opus encoder. About 32 kbps: a 30-minute
 * call is roughly 7 MB. The full-quality WAV files stay on this laptop as a backup.
 */

const RATE = 16_000;
const CHUNK = 960; // 60 ms per encode call
const MAX_LAG = RATE; // if one stream is 1 s behind, fill it with silence

// ---- Ogg pages ------------------------------------------------------------------------------
const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    t[i] = r >>> 0;
  }
  return t;
})();

function crc32(bytes: Uint8Array) {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) crc = ((crc << 8) ^ CRC_TABLE[((crc >>> 24) ^ bytes[i]) & 0xff]) >>> 0;
  return crc;
}

class OggWriter {
  private parts: Uint8Array[] = [];
  private seq = 0;
  private serial = (Math.random() * 0xffffffff) >>> 0;
  bytes = 0;

  page(packets: Uint8Array[], granule: bigint, flags: number) {
    const segs: number[] = [];
    for (const p of packets) {
      let n = p.length;
      while (n >= 255) { segs.push(255); n -= 255; }
      segs.push(n);
    }
    const dataLen = packets.reduce((s, p) => s + p.length, 0);
    const page = new Uint8Array(27 + segs.length + dataLen);
    const v = new DataView(page.buffer);
    page.set([0x4f, 0x67, 0x67, 0x53], 0); // OggS
    page[5] = flags;
    v.setBigUint64(6, granule, true);
    v.setUint32(14, this.serial, true);
    v.setUint32(18, this.seq++, true);
    page[26] = segs.length;
    page.set(segs, 27);
    let o = 27 + segs.length;
    for (const p of packets) { page.set(p, o); o += p.length; }
    v.setUint32(22, crc32(page), true);
    this.parts.push(page);
    this.bytes += page.length;
  }

  blob() { return new Blob(this.parts as BlobPart[], { type: "audio/ogg" }); }
}

function opusHead(preSkip: number) {
  const h = new Uint8Array(19);
  const v = new DataView(h.buffer);
  h.set(new TextEncoder().encode("OpusHead"), 0);
  h[8] = 1; h[9] = 2;
  v.setUint16(10, preSkip, true);
  v.setUint32(12, RATE, true);
  return h;
}

function opusTags() {
  const vendor = new TextEncoder().encode("DialTap");
  const t = new Uint8Array(8 + 4 + vendor.length + 4);
  const v = new DataView(t.buffer);
  t.set(new TextEncoder().encode("OpusTags"), 0);
  v.setUint32(8, vendor.length, true);
  t.set(vendor, 12);
  return t;
}

// ---- recorder -------------------------------------------------------------------------------
export class CallRecorder {
  private enc: AudioEncoder | null = null;
  private ogg = new OggWriter();
  private pending: Uint8Array[] = [];
  private granule = 0n; // 48 kHz samples
  private head: Uint8Array | null = null;
  private wroteHead = false;
  private streams: [Float32Array[], Float32Array[]] = [[], []];
  private queued: [number, number] = [0, 0];
  private ends: [number | null, number | null] = [null, null];
  private origin: number | null = null;
  private written = 0;
  error: string | null = null;

  static supported() {
    return typeof AudioEncoder !== "undefined";
  }

  start() {
    if (!CallRecorder.supported()) { this.error = "this Windows WebView cannot encode Opus"; return; }
    this.enc = new AudioEncoder({
      output: (chunk, meta) => {
        const desc = meta?.decoderConfig?.description;
        if (desc && !this.head) {
          const b = desc instanceof ArrayBuffer ? new Uint8Array(desc) : new Uint8Array((desc as ArrayBufferView).buffer, (desc as ArrayBufferView).byteOffset, (desc as ArrayBufferView).byteLength);
          if (b.length >= 19 && new TextDecoder().decode(b.slice(0, 8)) === "OpusHead") this.head = b.slice();
        }
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        this.writeHead();
        this.pending.push(data);
        this.granule += BigInt(Math.round(((chunk.duration ?? 20_000) * 48) / 1000));
        if (this.pending.length >= 50) this.flushPage(0);
      },
      error: (e) => { this.error = String(e); },
    });
    this.enc.configure({ codec: "opus", sampleRate: RATE, numberOfChannels: 2, bitrate: 32_000 });
  }

  private writeHead() {
    if (this.wroteHead) return;
    this.wroteHead = true;
    this.ogg.page([this.head ?? opusHead(312)], 0n, 0x02);
    this.ogg.page([opusTags()], 0n, 0);
  }

  private flushPage(flags: number) {
    if (!this.pending.length) return;
    this.ogg.page(this.pending, this.granule, flags);
    this.pending = [];
  }

  /** 100 ms of one stream (PCM16 mono) captured at `tsMs`. */
  push(stream: 0 | 1, tsMs: number, pcm: Int16Array) {
    if (!this.enc || this.error) return;
    if (this.origin == null) this.origin = tsMs;
    const at = Math.round(((tsMs - this.origin) * RATE) / 1000);
    const end = this.ends[stream] ?? 0;
    // a gap in the stream (app went quiet): fill with silence so both sides stay in step
    if (at - end > RATE / 10) this.add(stream, new Float32Array(at - end));
    const f = new Float32Array(pcm.length);
    for (let i = 0; i < pcm.length; i++) f[i] = pcm[i] / 32768;
    this.add(stream, f);
    this.pump(false);
  }

  private add(stream: 0 | 1, f: Float32Array) {
    this.streams[stream].push(f);
    this.queued[stream] += f.length;
    this.ends[stream] = (this.ends[stream] ?? 0) + f.length;
  }

  private take(stream: 0 | 1, n: number) {
    const out = new Float32Array(n);
    let o = 0;
    const q = this.streams[stream];
    while (o < n && q.length) {
      const head = q[0];
      const k = Math.min(head.length, n - o);
      out.set(head.subarray(0, k), o);
      o += k;
      if (k === head.length) q.shift(); else q[0] = head.subarray(k);
    }
    this.queued[stream] -= o;
    return out;
  }

  private pump(final: boolean) {
    for (;;) {
      const [a, b] = this.queued;
      let n = Math.min(a, b);
      if (n < CHUNK) {
        const lag = Math.abs(a - b);
        if (final ? Math.max(a, b) > 0 : lag > MAX_LAG) n = Math.min(Math.max(a, b), CHUNK);
        else return;
      } else n = CHUNK;
      const data = new Float32Array(n * 2);
      data.set(this.take(0, Math.min(n, this.queued[0])), 0);
      data.set(this.take(1, Math.min(n, this.queued[1])), n);
      this.enc!.encode(new AudioData({
        format: "f32-planar", sampleRate: RATE, numberOfFrames: n, numberOfChannels: 2,
        timestamp: Math.round((this.written * 1_000_000) / RATE), data,
      }));
      this.written += n;
    }
  }

  /** Finish the file. Null if nothing was recorded or the encoder failed. */
  async finish(): Promise<Blob | null> {
    if (!this.enc) return null;
    try {
      this.pump(true);
      await this.enc.flush();
      this.enc.close();
    } catch (e) {
      this.error = String(e);
    }
    this.enc = null;
    if (this.error || !this.wroteHead) return null;
    // The last page's position marks the true end, so players drop the encoder's tail padding.
    const preSkip = this.head ? new DataView(this.head.buffer, this.head.byteOffset).getUint16(10, true) : 312;
    this.granule = BigInt(this.written * 3 + preSkip);
    this.flushPage(0x04);
    return this.ogg.blob();
  }

  get seconds() { return this.written / RATE; }
}
