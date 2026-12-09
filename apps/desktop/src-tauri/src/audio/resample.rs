//! Interleaved PCM16 at any rate/channel count → 16 kHz mono PCM16.
//!
//! Only used when WASAPI could not do the conversion for us (AUTOCONVERTPCM),
//! e.g. a process-loopback client that only accepted 48 kHz stereo.
//! Windowed-sinc (Hann, 2×16 taps) fractional resampler — plenty for speech/STT.

use std::f64::consts::PI;

pub const OUT_RATE: u32 = 16_000;
const HALF_TAPS: usize = 16;

pub struct Resampler {
    channels: usize,
    passthrough: bool,
    step: f64,   // input samples per output sample
    cutoff: f64, // normalised to input Nyquist (0..1]
    buf: Vec<f32>,
    pos: f64,
}

impl Resampler {
    pub fn new(in_rate: u32, channels: u16) -> Self {
        let step = in_rate as f64 / OUT_RATE as f64;
        Self {
            channels: channels.max(1) as usize,
            passthrough: in_rate == OUT_RATE && channels == 1,
            step,
            cutoff: (1.0 / step).min(1.0) * 0.92,
            buf: vec![0.0; HALF_TAPS],
            pos: HALF_TAPS as f64,
        }
    }

    pub fn process(&mut self, interleaved: &[i16]) -> Vec<i16> {
        if self.passthrough {
            return interleaved.to_vec();
        }
        let ch = self.channels;
        for frame in interleaved.chunks_exact(ch) {
            let sum: i32 = frame.iter().map(|&s| s as i32).sum();
            self.buf.push(sum as f32 / ch as f32);
        }
        let mut out = Vec::with_capacity((interleaved.len() / ch) * 2 / self.step.max(1.0) as usize + 2);
        while self.pos + (HALF_TAPS as f64) < self.buf.len() as f64 {
            let centre = self.pos.floor() as isize;
            let mut acc = 0.0f64;
            for k in (centre - HALF_TAPS as isize + 1)..=(centre + HALF_TAPS as isize) {
                let x = self.pos - k as f64;
                acc += self.buf[k as usize] as f64 * self.kernel(x);
            }
            out.push(acc.round().clamp(i16::MIN as f64, i16::MAX as f64) as i16);
            self.pos += self.step;
        }
        // drop history we no longer need
        let keep_from = self.pos.floor() as isize - HALF_TAPS as isize;
        if keep_from > 0 {
            self.buf.drain(..keep_from as usize);
            self.pos -= keep_from as f64;
        }
        out
    }

    fn kernel(&self, x: f64) -> f64 {
        let half = HALF_TAPS as f64;
        if x.abs() >= half {
            return 0.0;
        }
        let t = self.cutoff * x;
        let sinc = if t.abs() < 1e-9 { 1.0 } else { (PI * t).sin() / (PI * t) };
        let window = 0.5 * (1.0 + (PI * x / half).cos());
        self.cutoff * sinc * window
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn passthrough_16k_mono() {
        let mut r = Resampler::new(16_000, 1);
        assert_eq!(r.process(&[1, 2, 3]), vec![1, 2, 3]);
    }

    #[test]
    fn downsample_48k_stereo_length_and_tone() {
        let mut r = Resampler::new(48_000, 2);
        // 1 s of a 440 Hz tone, stereo
        let mut input = Vec::new();
        for i in 0..48_000 {
            let v = ((2.0 * PI * 440.0 * i as f64 / 48_000.0).sin() * 10_000.0) as i16;
            input.push(v);
            input.push(v);
        }
        let mut out = Vec::new();
        for chunk in input.chunks(960) {
            out.extend(r.process(chunk));
        }
        assert!((out.len() as i64 - 16_000).abs() < 40, "len {}", out.len());
        let peak = out[2000..].iter().map(|s| s.abs()).max().unwrap();
        assert!(peak > 9_000 && peak < 11_000, "peak {peak}");
    }
}
