//! CPU % of this process and battery level, for the per-test measurements.

use std::time::Instant;

use windows::Win32::Foundation::FILETIME;
use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
use windows::Win32::System::Threading::{GetCurrentProcess, GetProcessTimes};

pub struct CpuMeter {
    last_cpu_100ns: u64,
    last_wall: Instant,
    cores: f64,
}

fn ft(f: FILETIME) -> u64 {
    ((f.dwHighDateTime as u64) << 32) | f.dwLowDateTime as u64
}

fn process_cpu_100ns() -> u64 {
    let (mut c, mut e, mut k, mut u) = (FILETIME::default(), FILETIME::default(), FILETIME::default(), FILETIME::default());
    unsafe {
        if GetProcessTimes(GetCurrentProcess(), &mut c, &mut e, &mut k, &mut u).is_ok() {
            return ft(k) + ft(u);
        }
    }
    0
}

impl CpuMeter {
    pub fn new() -> Self {
        Self {
            last_cpu_100ns: process_cpu_100ns(),
            last_wall: Instant::now(),
            cores: std::thread::available_parallelism().map(|n| n.get() as f64).unwrap_or(1.0),
        }
    }

    /// Average CPU % of this process across all cores since the last call (0-100).
    pub fn sample(&mut self) -> f64 {
        let cpu = process_cpu_100ns();
        let wall = self.last_wall.elapsed().as_secs_f64();
        let used = (cpu.saturating_sub(self.last_cpu_100ns)) as f64 / 1e7;
        self.last_cpu_100ns = cpu;
        self.last_wall = Instant::now();
        if wall <= 0.0 {
            return 0.0;
        }
        (used / wall / self.cores * 100.0).clamp(0.0, 100.0)
    }
}

/// (battery %, on AC). Battery is None on desktops / unknown.
pub fn battery() -> (Option<u8>, Option<bool>) {
    let mut s = SYSTEM_POWER_STATUS::default();
    unsafe {
        if GetSystemPowerStatus(&mut s).is_err() {
            return (None, None);
        }
    }
    let pct = if s.BatteryLifePercent == 255 { None } else { Some(s.BatteryLifePercent) };
    let ac = match s.ACLineStatus {
        0 => Some(false),
        1 => Some(true),
        _ => None,
    };
    (pct, ac)
}
