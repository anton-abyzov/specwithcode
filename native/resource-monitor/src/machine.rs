//! Whole-machine process rows for the `machineSample` request (protocol v4).
//!
//! Each sample lists every process on the host, including other users'
//! processes, which are marked `readable: false`. Per-process metadata (exe
//! path, command, cwd, thread marker, responsible pid) is read once per
//! process identity and sent only with the first row for that identity.
//!
//! This module owns its own `sysinfo::System` instances, so a machine sample
//! never resets the CPU baseline of the periodic snapshot collector.

// The /proc, kinfo and PROCARGS2 parsers are pure and tested on every host,
// but each platform calls only its own.
#![allow(dead_code)]

use serde::Serialize;
use std::collections::HashMap;
use std::time::Instant;
use sysinfo::System;

use super::{PROTOCOL_VERSION, truncate_utf8, unix_time_ms};

/// Environment variable Persi sets on processes it starts for a thread.
pub const THREAD_ID_ENV: &str = "SPECWEAVE_STUDIO_THREAD_ID";
/// The contract caps `meta.command` at 512 characters; bytes are a safe bound.
const MAX_COMMAND_BYTES: usize = 512;
const MAX_NAME_BYTES: usize = 1_024;
const MAX_PATH_BYTES: usize = 4_096;
const MAX_THREAD_ID_BYTES: usize = 256;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum MemoryMetric {
    Footprint,
    Resident,
    Private,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessMeta {
    #[serde(skip_serializing_if = "Option::is_none")]
    pub exe_path: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub command: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub cwd: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub thread_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub responsible_pid: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineProcessRow {
    pub pid: u32,
    pub ppid: u32,
    pub start_time_ms: u64,
    pub name: String,
    pub readable: bool,
    pub cpu_time_ms: u64,
    pub child_cpu_time_ms: u64,
    pub memory_bytes: u64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub uid: Option<u32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub meta: Option<ProcessMeta>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HostTotals {
    pub cpu_count: u32,
    /// Serialized as `null` (not omitted) on the first sample.
    pub cpu_utilization: Option<f64>,
    pub total_memory_bytes: u64,
    pub available_memory_bytes: u64,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MachineSnapshotEvent<'a> {
    pub version: u32,
    #[serde(rename = "type")]
    pub event_type: &'static str,
    pub request_id: &'a str,
    pub sampled_at_unix_ms: u64,
    pub collection_duration_micros: u64,
    pub memory_metric: MemoryMetric,
    pub host: HostTotals,
    pub unreadable_process_count: usize,
    pub processes: Vec<MachineProcessRow>,
}

/// A row as the platform layer reads it each sample, before naming and meta.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct RawRow {
    pub pid: u32,
    pub ppid: u32,
    pub start_time_ms: u64,
    pub uid: Option<u32>,
    /// Cheap per-sample name (kernel comm). A change means the process exec'd.
    pub comm: String,
    pub readable: bool,
    pub cpu_time_ms: u64,
    pub child_cpu_time_ms: u64,
    pub memory_bytes: u64,
}

#[derive(Debug, Clone)]
struct SeenIdentity {
    start_time_ms: u64,
    comm: String,
    name: String,
}

/// Returns the display name for `row` and, on first sight of its identity
/// (pid + start time + comm), the metadata to send with it. `next` collects
/// the identities seen this sample, so dead pids drop out of the set.
fn resolve_identity(
    previous: &mut HashMap<u32, SeenIdentity>,
    next: &mut HashMap<u32, SeenIdentity>,
    row: &RawRow,
    describe: &mut impl FnMut(&RawRow) -> (String, ProcessMeta),
) -> (String, Option<ProcessMeta>) {
    if let Some(seen) = previous.remove(&row.pid)
        && seen.start_time_ms == row.start_time_ms
        && seen.comm == row.comm
    {
        let name = seen.name.clone();
        next.insert(row.pid, seen);
        return (name, None);
    }
    let (name, meta) = describe(row);
    next.insert(
        row.pid,
        SeenIdentity {
            start_time_ms: row.start_time_ms,
            comm: row.comm.clone(),
            name: name.clone(),
        },
    );
    (name, Some(meta))
}

struct HostSampler {
    system: System,
    primed: bool,
}

impl HostSampler {
    fn new() -> Self {
        Self {
            system: System::new(),
            primed: false,
        }
    }

    fn sample(&mut self) -> HostTotals {
        self.system.refresh_cpu_usage();
        self.system.refresh_memory();
        let cpu_utilization = if self.primed {
            normalize_utilization(self.system.global_cpu_usage())
        } else {
            None
        };
        self.primed = true;
        HostTotals {
            cpu_count: u32::try_from(self.system.cpus().len()).unwrap_or(u32::MAX),
            cpu_utilization,
            total_memory_bytes: self.system.total_memory(),
            available_memory_bytes: available_memory(&self.system),
        }
    }
}

/// On macOS, sysinfo's `available_memory` counts active pages as available
/// (about 121 of 128 GiB on a busy host), so subtract Activity Monitor's
/// "Memory Used" (app memory + wired + compressed) from the total instead.
fn available_memory(system: &System) -> u64 {
    if cfg!(target_os = "macos") {
        system.total_memory().saturating_sub(system.used_memory())
    } else {
        system.available_memory()
    }
}

fn normalize_utilization(percent: f32) -> Option<f64> {
    let fraction = f64::from(percent) / 100.0;
    fraction.is_finite().then(|| fraction.clamp(0.0, 1.0))
}

pub struct MachineSampler {
    host: HostSampler,
    platform: platform::Platform,
    seen: HashMap<u32, SeenIdentity>,
}

impl MachineSampler {
    pub fn new() -> Self {
        Self {
            host: HostSampler::new(),
            platform: platform::Platform::new(),
            seen: HashMap::new(),
        }
    }

    pub fn sample<'a>(&mut self, request_id: &'a str) -> MachineSnapshotEvent<'a> {
        let started = Instant::now();
        let raw_rows = self.platform.rows();
        let mut previous = std::mem::take(&mut self.seen);
        let mut next = HashMap::with_capacity(raw_rows.len());
        let os = &mut self.platform;
        let mut describe = |row: &RawRow| os.describe(row);
        let mut unreadable_process_count = 0usize;
        let mut processes = raw_rows
            .into_iter()
            // The contract requires positive pids (pid 0 is the kernel).
            .filter(|row| row.pid != 0)
            .map(|row| {
                let (name, meta) = resolve_identity(&mut previous, &mut next, &row, &mut describe);
                if !row.readable {
                    unreadable_process_count += 1;
                }
                MachineProcessRow {
                    pid: row.pid,
                    ppid: row.ppid,
                    start_time_ms: row.start_time_ms,
                    name,
                    readable: row.readable,
                    cpu_time_ms: if row.readable { row.cpu_time_ms } else { 0 },
                    child_cpu_time_ms: if row.readable {
                        row.child_cpu_time_ms
                    } else {
                        0
                    },
                    memory_bytes: if row.readable { row.memory_bytes } else { 0 },
                    uid: row.uid,
                    meta,
                }
            })
            .collect::<Vec<_>>();
        self.seen = next;
        processes.sort_by_key(|row| row.pid);
        let host = self.host.sample();
        MachineSnapshotEvent {
            version: PROTOCOL_VERSION,
            event_type: "machineSnapshot",
            request_id,
            sampled_at_unix_ms: unix_time_ms(),
            collection_duration_micros: started.elapsed().as_micros() as u64,
            memory_metric: platform::MEMORY_METRIC,
            host,
            unreadable_process_count,
            processes,
        }
    }
}

// ---------------------------------------------------------------------------
// Pure helpers. Not platform-gated so they are unit-tested on every host.
// ---------------------------------------------------------------------------

/// Converts Mach absolute-time ticks to milliseconds. `proc_pid_rusage`
/// reports CPU times in ticks; on Apple silicon one tick is 125/3 ns.
pub(crate) fn mach_ticks_to_ms(ticks: u64, numer: u32, denom: u32) -> u64 {
    if denom == 0 {
        return 0;
    }
    let nanos = u128::from(ticks) * u128::from(numer) / u128::from(denom);
    u64::try_from(nanos / 1_000_000).unwrap_or(u64::MAX)
}

/// Converts clock ticks (`/proc/<pid>/stat` units, `CLK_TCK` per second) to ms.
pub(crate) fn clock_ticks_to_ms(ticks: u64, ticks_per_second: u64) -> u64 {
    if ticks_per_second == 0 {
        return 0;
    }
    let ms = u128::from(ticks) * 1_000 / u128::from(ticks_per_second);
    u64::try_from(ms).unwrap_or(u64::MAX)
}

fn lossy(bytes: &[u8]) -> String {
    String::from_utf8_lossy(bytes).into_owned()
}

/// Joins argv into one command string within the contract's 512 limit.
pub(crate) fn command_from_argv(argv: &[String]) -> Option<String> {
    let command = argv.join(" ");
    let command = command.trim();
    (!command.is_empty()).then(|| truncate_utf8(command.to_owned(), MAX_COMMAND_BYTES))
}

/// Finds the thread marker among `KEY=value` environment entries.
pub(crate) fn thread_marker<'a>(entries: impl IntoIterator<Item = &'a [u8]>) -> Option<String> {
    let prefix = format!("{THREAD_ID_ENV}=");
    entries.into_iter().find_map(|entry| {
        let value = entry.strip_prefix(prefix.as_bytes())?;
        let value = lossy(value);
        let value = value.trim();
        (!value.is_empty()).then(|| truncate_utf8(value.to_owned(), MAX_THREAD_ID_BYTES))
    })
}

/// Parses a macOS `KERN_PROCARGS2` buffer:
/// `[argc: i32][exec path]\0[\0 padding][argv[0]]\0...[argv[argc-1]]\0[env]\0...`.
/// Returns argv and the thread marker from the environment.
pub(crate) fn parse_procargs2(buffer: &[u8]) -> Option<(Vec<String>, Option<String>)> {
    let argc = i32::from_ne_bytes(buffer.get(..4)?.try_into().ok()?);
    let argc = usize::try_from(argc).ok()?;
    let mut rest = &buffer[4..];
    // Skip the exec path and the NUL padding after it.
    let exec_end = rest.iter().position(|byte| *byte == 0)?;
    rest = &rest[exec_end..];
    while rest.first() == Some(&0) {
        rest = &rest[1..];
    }
    let mut fields = rest.split(|byte| *byte == 0);
    let mut argv = Vec::with_capacity(argc.min(64));
    for _ in 0..argc {
        let Some(arg) = fields.next() else { break };
        argv.push(lossy(arg));
    }
    // The environment ends at the first empty entry.
    let marker = thread_marker(fields.take_while(|entry| !entry.is_empty()));
    Some((argv, marker))
}

/// Fields read from one `/proc/<pid>/stat` line.
#[derive(Debug, Clone, PartialEq, Eq)]
pub(crate) struct ProcStat {
    pub comm: String,
    pub ppid: u32,
    pub kernel_thread: bool,
    pub utime: u64,
    pub stime: u64,
    pub cutime: u64,
    pub cstime: u64,
    pub starttime: u64,
}

/// Parses `/proc/<pid>/stat`. The comm field is wrapped in parentheses and may
/// itself contain spaces and parentheses, so fields are split after the last `)`.
pub(crate) fn parse_proc_stat(line: &str) -> Option<ProcStat> {
    let open = line.find('(')?;
    let close = line.rfind(')')?;
    if close < open {
        return None;
    }
    let comm = line[open + 1..close].to_owned();
    // Fields after comm start at field 3 (state), so index 0 here is field 3.
    let fields = line[close + 1..].split_whitespace().collect::<Vec<_>>();
    let field = |number: usize| -> Option<u64> { fields.get(number - 3)?.parse::<u64>().ok() };
    let utime = field(14)?;
    let stime = field(15)?;
    // cutime and cstime are signed in the kernel ABI; treat negatives as 0.
    let signed = |number: usize| -> Option<u64> {
        let value = fields.get(number - 3)?.parse::<i64>().ok()?;
        Some(u64::try_from(value).unwrap_or(0))
    };
    Some(ProcStat {
        comm,
        ppid: u32::try_from(field(4)?).ok()?,
        kernel_thread: field(9)? & 0x0020_0000 != 0, // Linux PF_KTHREAD
        utime,
        stime,
        cutime: signed(16)?,
        cstime: signed(17)?,
        starttime: field(22)?,
    })
}

/// Reads the effective uid from `/proc/<pid>/status` (`Uid: real effective ...`).
pub(crate) fn parse_status_uid(status: &str) -> Option<u32> {
    status
        .lines()
        .find_map(|line| line.strip_prefix("Uid:"))
        .and_then(|values| values.split_whitespace().nth(1))
        .and_then(|value| value.parse().ok())
}

/// Reads boot time (seconds since the epoch) from `/proc/stat`.
pub(crate) fn parse_boot_time_secs(stat: &str) -> Option<u64> {
    stat.lines()
        .find_map(|line| line.strip_prefix("btime "))
        .and_then(|value| value.trim().parse().ok())
}

/// Resident pages from `/proc/<pid>/statm` (second field).
pub(crate) fn parse_statm_resident_pages(statm: &str) -> Option<u64> {
    statm.split_whitespace().nth(1)?.parse().ok()
}

fn file_name(path: &str) -> Option<String> {
    std::path::Path::new(path)
        .file_name()
        .map(|name| name.to_string_lossy().into_owned())
        .filter(|name| !name.is_empty())
}

// ---------------------------------------------------------------------------
// macOS: libproc and sysctl directly.
// ---------------------------------------------------------------------------

/// Layout of `struct kinfo_proc` on 64-bit Darwin (arm64 and x86_64 share it).
/// Checked by `kinfo_table_matches_bsd_info_for_this_process`.
pub(crate) mod kinfo {
    pub const SIZE: usize = 648;
    pub const START_TIME: usize = 0; // kp_proc.p_un.__p_starttime (timeval)
    pub const PID: usize = 40; // kp_proc.p_pid
    pub const COMM: usize = 243; // kp_proc.p_comm[17]
    pub const COMM_LEN: usize = 17;
    pub const UID: usize = 420; // kp_eproc.e_ucred.cr_uid (effective)
    pub const PPID: usize = 560; // kp_eproc.e_ppid

    #[derive(Debug, Clone, PartialEq, Eq)]
    pub struct Record {
        pub pid: u32,
        pub ppid: u32,
        pub uid: u32,
        pub start_time_ms: u64,
        pub comm: String,
    }

    fn i32_at(record: &[u8], offset: usize) -> i32 {
        i32::from_ne_bytes(record[offset..offset + 4].try_into().unwrap_or([0; 4]))
    }

    fn i64_at(record: &[u8], offset: usize) -> i64 {
        i64::from_ne_bytes(record[offset..offset + 8].try_into().unwrap_or([0; 8]))
    }

    /// Splits a `KERN_PROC_ALL` buffer into records. `None` when the length
    /// is not a whole number of records, which means the layout differs.
    pub fn parse(buffer: &[u8]) -> Option<Vec<Record>> {
        if buffer.len() % SIZE != 0 {
            return None;
        }
        Some(
            buffer
                .chunks_exact(SIZE)
                .filter_map(|record| {
                    let pid = u32::try_from(i32_at(record, PID)).ok()?;
                    let seconds = u64::try_from(i64_at(record, START_TIME)).unwrap_or(0);
                    // timeval.tv_usec is a 32-bit suseconds_t after tv_sec.
                    let micros = u64::try_from(i32_at(record, START_TIME + 8)).unwrap_or(0);
                    let comm = &record[COMM..COMM + COMM_LEN];
                    let comm_end = comm.iter().position(|byte| *byte == 0).unwrap_or(COMM_LEN);
                    Some(Record {
                        pid,
                        ppid: u32::try_from(i32_at(record, PPID)).unwrap_or(0),
                        uid: u32::from_ne_bytes(record[UID..UID + 4].try_into().unwrap_or([0; 4])),
                        start_time_ms: seconds.saturating_mul(1_000).saturating_add(micros / 1_000),
                        comm: String::from_utf8_lossy(&comm[..comm_end]).into_owned(),
                    })
                })
                .collect(),
        )
    }
}

#[cfg(target_os = "macos")]
mod platform {
    use super::{
        MAX_NAME_BYTES, MAX_PATH_BYTES, MemoryMetric, ProcessMeta, RawRow, command_from_argv,
        file_name, kinfo, mach_ticks_to_ms, parse_procargs2,
    };
    use crate::truncate_utf8;
    use std::ffi::CStr;
    use std::mem::{MaybeUninit, size_of};

    pub const MEMORY_METRIC: MemoryMetric = MemoryMetric::Footprint;

    #[repr(C)]
    struct MachTimebaseInfo {
        numer: u32,
        denom: u32,
    }

    unsafe extern "C" {
        // Exported by libSystem; used by Activity Monitor for "responsible" apps.
        fn responsibility_get_pid_responsible_for_pid(pid: libc::pid_t) -> libc::pid_t;
        // Declared here because the libc binding is deprecated in favour of mach2.
        fn mach_timebase_info(info: *mut MachTimebaseInfo) -> libc::c_int;
    }

    pub struct Platform {
        timebase_numer: u32,
        timebase_denom: u32,
        args_buffer: Vec<u8>,
    }

    impl Platform {
        pub fn new() -> Self {
            let mut timebase = MachTimebaseInfo { numer: 0, denom: 0 };
            // SAFETY: mach_timebase_info writes into the struct we own.
            let status = unsafe { mach_timebase_info(&mut timebase) };
            let (numer, denom) = if status == 0 && timebase.denom != 0 {
                (timebase.numer, timebase.denom)
            } else {
                (1, 1)
            };
            Self {
                timebase_numer: numer,
                timebase_denom: denom,
                args_buffer: Vec::new(),
            }
        }

        pub fn rows(&mut self) -> Vec<RawRow> {
            let records = kinfo_table().unwrap_or_else(fallback_table);
            records
                .into_iter()
                .filter_map(|record| self.row(record))
                .collect()
        }

        fn row(&self, record: kinfo::Record) -> Option<RawRow> {
            let mut row = RawRow {
                pid: record.pid,
                ppid: record.ppid,
                start_time_ms: record.start_time_ms,
                uid: Some(record.uid),
                comm: record.comm,
                readable: false,
                cpu_time_ms: 0,
                child_cpu_time_ms: 0,
                memory_bytes: 0,
            };
            if record.pid == 0 {
                return Some(row);
            }
            match rusage(record.pid) {
                Ok(info) => {
                    let ms = |ticks: u64| {
                        mach_ticks_to_ms(ticks, self.timebase_numer, self.timebase_denom)
                    };
                    row.readable = true;
                    row.cpu_time_ms = ms(info.ri_user_time.saturating_add(info.ri_system_time));
                    row.child_cpu_time_ms = ms(info
                        .ri_child_user_time
                        .saturating_add(info.ri_child_system_time));
                    row.memory_bytes = info.ri_phys_footprint;
                    Some(row)
                }
                // Another user's or a protected process: keep it, unreadable.
                Err(errno) if errno == libc::EPERM => Some(row),
                // Exited since the table was read.
                Err(_) => None,
            }
        }

        pub fn describe(&mut self, row: &RawRow) -> (String, ProcessMeta) {
            let pid = row.pid as libc::pid_t;
            let exe_path = pid_path(pid);
            let mut meta = ProcessMeta {
                exe_path: exe_path.clone(),
                ..ProcessMeta::default()
            };
            let mut bsd_name = None;
            if row.readable {
                bsd_name = bsd_name_of(pid);
                meta.cwd = cwd_of(pid);
                if let Some((argv, marker)) = self.procargs(pid) {
                    meta.command = command_from_argv(&argv);
                    meta.thread_id = marker;
                }
            }
            // SAFETY: plain syscall wrapper taking a pid.
            let responsible = unsafe { responsibility_get_pid_responsible_for_pid(pid) };
            meta.responsible_pid = u32::try_from(responsible).ok().filter(|pid| *pid > 0);
            let name = bsd_name
                .or_else(|| exe_path.as_deref().and_then(file_name))
                .unwrap_or_else(|| row.comm.clone());
            (truncate_utf8(name, MAX_NAME_BYTES), meta)
        }

        fn procargs(&mut self, pid: libc::pid_t) -> Option<(Vec<String>, Option<String>)> {
            if self.args_buffer.is_empty() {
                self.args_buffer = vec![0; arg_max()];
            }
            let mut mib = [libc::CTL_KERN, libc::KERN_PROCARGS2, pid];
            let mut size = self.args_buffer.len();
            // SAFETY: the buffer is `size` bytes long and sysctl writes at most that.
            let status = unsafe {
                libc::sysctl(
                    mib.as_mut_ptr(),
                    3,
                    self.args_buffer.as_mut_ptr().cast(),
                    &mut size,
                    std::ptr::null_mut(),
                    0,
                )
            };
            if status != 0 {
                return None;
            }
            parse_procargs2(&self.args_buffer[..size.min(self.args_buffer.len())])
        }
    }

    fn errno() -> i32 {
        std::io::Error::last_os_error().raw_os_error().unwrap_or(0)
    }

    fn rusage(pid: u32) -> Result<libc::rusage_info_v4, i32> {
        let mut info = MaybeUninit::<libc::rusage_info_v4>::zeroed();
        // SAFETY: RUSAGE_INFO_V4 fills a rusage_info_v4, which we own.
        let status = unsafe {
            libc::proc_pid_rusage(
                pid as libc::pid_t,
                libc::RUSAGE_INFO_V4,
                info.as_mut_ptr().cast(),
            )
        };
        if status == 0 {
            // SAFETY: the call succeeded and initialised the struct.
            Ok(unsafe { info.assume_init() })
        } else {
            Err(errno())
        }
    }

    fn arg_max() -> usize {
        let mut mib = [libc::CTL_KERN, libc::KERN_ARGMAX];
        let mut value: libc::c_int = 0;
        let mut size = size_of::<libc::c_int>();
        // SAFETY: KERN_ARGMAX writes one c_int.
        let status = unsafe {
            libc::sysctl(
                mib.as_mut_ptr(),
                2,
                (&mut value as *mut libc::c_int).cast(),
                &mut size,
                std::ptr::null_mut(),
                0,
            )
        };
        if status == 0 && value > 0 {
            value as usize
        } else {
            1024 * 1024
        }
    }

    /// One `KERN_PROC_ALL` call lists pid, ppid, uid, start time and comm for
    /// every process, other users' included.
    pub(super) fn kinfo_table() -> Option<Vec<kinfo::Record>> {
        let mut mib = [libc::CTL_KERN, libc::KERN_PROC, libc::KERN_PROC_ALL, 0];
        for _ in 0..3 {
            let mut size = 0usize;
            // SAFETY: a null buffer asks for the needed size.
            let status = unsafe {
                libc::sysctl(
                    mib.as_mut_ptr(),
                    3,
                    std::ptr::null_mut(),
                    &mut size,
                    std::ptr::null_mut(),
                    0,
                )
            };
            if status != 0 || size == 0 {
                return None;
            }
            size += size / 4;
            let mut buffer = vec![0u8; size];
            // SAFETY: the buffer is `size` bytes long.
            let status = unsafe {
                libc::sysctl(
                    mib.as_mut_ptr(),
                    3,
                    buffer.as_mut_ptr().cast(),
                    &mut size,
                    std::ptr::null_mut(),
                    0,
                )
            };
            if status == 0 {
                buffer.truncate(size);
                return kinfo::parse(&buffer);
            }
            if errno() != libc::ENOMEM {
                return None;
            }
        }
        None
    }

    /// Used only if the kinfo layout check fails: readable processes get
    /// their identity from PROC_PIDTBSDINFO, others keep pid and exe name.
    fn fallback_table() -> Vec<kinfo::Record> {
        // SAFETY: a null buffer asks for the pid count.
        let count = unsafe { libc::proc_listallpids(std::ptr::null_mut(), 0) };
        let capacity = usize::try_from(count).unwrap_or(0) + 256;
        let mut pids = vec![0 as libc::pid_t; capacity];
        // SAFETY: the buffer holds `capacity` pids.
        let count = unsafe {
            libc::proc_listallpids(
                pids.as_mut_ptr().cast(),
                (capacity * size_of::<libc::pid_t>()) as libc::c_int,
            )
        };
        pids.truncate(usize::try_from(count).unwrap_or(0));
        pids.into_iter()
            .filter_map(|pid| {
                let pid_u32 = u32::try_from(pid).ok()?;
                Some(match bsd_info(pid) {
                    Some(info) => kinfo::Record {
                        pid: pid_u32,
                        ppid: info.pbi_ppid,
                        uid: info.pbi_uid,
                        start_time_ms: info
                            .pbi_start_tvsec
                            .saturating_mul(1_000)
                            .saturating_add(info.pbi_start_tvusec / 1_000),
                        comm: c_chars(&info.pbi_comm),
                    },
                    None => kinfo::Record {
                        pid: pid_u32,
                        ppid: 0,
                        uid: 0,
                        start_time_ms: 0,
                        comm: pid_path(pid)
                            .as_deref()
                            .and_then(file_name)
                            .unwrap_or_default(),
                    },
                })
            })
            .collect()
    }

    pub(super) fn bsd_info(pid: libc::pid_t) -> Option<libc::proc_bsdinfo> {
        let mut info = MaybeUninit::<libc::proc_bsdinfo>::zeroed();
        let size = size_of::<libc::proc_bsdinfo>() as libc::c_int;
        // SAFETY: PROC_PIDTBSDINFO fills a proc_bsdinfo, which we own.
        let written = unsafe {
            libc::proc_pidinfo(
                pid,
                libc::PROC_PIDTBSDINFO,
                0,
                info.as_mut_ptr().cast(),
                size,
            )
        };
        // SAFETY: the kernel wrote the whole struct.
        (written == size).then(|| unsafe { info.assume_init() })
    }

    fn bsd_name_of(pid: libc::pid_t) -> Option<String> {
        let info = bsd_info(pid)?;
        let name = c_chars(&info.pbi_name);
        let name = if name.is_empty() {
            c_chars(&info.pbi_comm)
        } else {
            name
        };
        (!name.is_empty()).then_some(name)
    }

    fn pid_path(pid: libc::pid_t) -> Option<String> {
        let mut buffer = vec![0u8; libc::PROC_PIDPATHINFO_MAXSIZE as usize];
        // SAFETY: the buffer is PROC_PIDPATHINFO_MAXSIZE bytes long.
        let written = unsafe {
            libc::proc_pidpath(
                pid,
                buffer.as_mut_ptr().cast(),
                libc::PROC_PIDPATHINFO_MAXSIZE as u32,
            )
        };
        let written = usize::try_from(written).ok().filter(|len| *len > 0)?;
        buffer.truncate(written);
        Some(truncate_utf8(
            String::from_utf8_lossy(&buffer).into_owned(),
            MAX_PATH_BYTES,
        ))
    }

    fn cwd_of(pid: libc::pid_t) -> Option<String> {
        let mut info = MaybeUninit::<libc::proc_vnodepathinfo>::zeroed();
        let size = size_of::<libc::proc_vnodepathinfo>() as libc::c_int;
        // SAFETY: PROC_PIDVNODEPATHINFO fills a proc_vnodepathinfo, which we own.
        let written = unsafe {
            libc::proc_pidinfo(
                pid,
                libc::PROC_PIDVNODEPATHINFO,
                0,
                info.as_mut_ptr().cast(),
                size,
            )
        };
        if written != size {
            return None;
        }
        // SAFETY: the kernel wrote the whole struct.
        let info = unsafe { info.assume_init() };
        let path = &info.pvi_cdir.vip_path;
        // SAFETY: vip_path is a contiguous MAXPATHLEN byte array.
        let bytes =
            unsafe { std::slice::from_raw_parts(path.as_ptr().cast::<u8>(), size_of_val(path)) };
        let end = bytes.iter().position(|byte| *byte == 0)?;
        (end > 0).then(|| String::from_utf8_lossy(&bytes[..end]).into_owned())
    }

    fn c_chars(chars: &[libc::c_char]) -> String {
        // SAFETY: c_char and u8 have the same size and alignment.
        let bytes = unsafe { std::slice::from_raw_parts(chars.as_ptr().cast::<u8>(), chars.len()) };
        CStr::from_bytes_until_nul(bytes)
            .map(|value| value.to_string_lossy().into_owned())
            .unwrap_or_else(|_| String::from_utf8_lossy(bytes).into_owned())
    }
}

// ---------------------------------------------------------------------------
// Linux: /proc.
// ---------------------------------------------------------------------------

#[cfg(target_os = "linux")]
mod platform {
    use super::{
        MAX_NAME_BYTES, MAX_PATH_BYTES, MemoryMetric, ProcessMeta, RawRow, clock_ticks_to_ms,
        command_from_argv, parse_boot_time_secs, parse_proc_stat, parse_statm_resident_pages,
        parse_status_uid, thread_marker,
    };
    use crate::truncate_utf8;
    use std::fs;

    pub const MEMORY_METRIC: MemoryMetric = MemoryMetric::Resident;

    pub struct Platform {
        ticks_per_second: u64,
        page_size: u64,
        boot_time_ms: u64,
        effective_uid: u32,
    }

    impl Platform {
        pub fn new() -> Self {
            // SAFETY: sysconf only reads configuration values.
            let ticks = unsafe { libc::sysconf(libc::_SC_CLK_TCK) };
            // SAFETY: as above.
            let page = unsafe { libc::sysconf(libc::_SC_PAGESIZE) };
            let boot_secs = fs::read_to_string("/proc/stat")
                .ok()
                .and_then(|stat| parse_boot_time_secs(&stat))
                .unwrap_or(0);
            Self {
                ticks_per_second: u64::try_from(ticks).ok().filter(|v| *v > 0).unwrap_or(100),
                page_size: u64::try_from(page).ok().filter(|v| *v > 0).unwrap_or(4_096),
                boot_time_ms: boot_secs.saturating_mul(1_000),
                // SAFETY: geteuid only returns the caller’s effective uid.
                effective_uid: unsafe { libc::geteuid() },
            }
        }

        pub fn rows(&mut self) -> Vec<RawRow> {
            let Ok(entries) = fs::read_dir("/proc") else {
                return Vec::new();
            };
            entries
                .filter_map(Result::ok)
                .filter_map(|entry| entry.file_name().to_str()?.parse::<u32>().ok())
                .filter_map(|pid| self.row(pid))
                .collect()
        }

        fn row(&self, pid: u32) -> Option<RawRow> {
            let base = format!("/proc/{pid}");
            let stat = parse_proc_stat(&fs::read_to_string(format!("{base}/stat")).ok()?)?;
            let ms = |ticks: u64| clock_ticks_to_ms(ticks, self.ticks_per_second);
            let uid = fs::read_to_string(format!("{base}/status"))
                .ok()
                .and_then(|status| parse_status_uid(&status));
            // Public /proc stats include other users and kernel threads. Only describe our
            // own user processes. The host residual accounts for the rest.
            let own = uid == Some(self.effective_uid) && !stat.kernel_thread;
            let memory_bytes = fs::read_to_string(format!("{base}/statm"))
                .ok()
                .and_then(|statm| parse_statm_resident_pages(&statm))
                .map(|pages| pages.saturating_mul(self.page_size));
            Some(RawRow {
                pid,
                ppid: stat.ppid,
                start_time_ms: self.boot_time_ms.saturating_add(ms(stat.starttime)),
                uid,
                comm: stat.comm,
                readable: own && memory_bytes.is_some(),
                cpu_time_ms: ms(stat.utime.saturating_add(stat.stime)),
                child_cpu_time_ms: ms(stat.cutime.saturating_add(stat.cstime)),
                memory_bytes: memory_bytes.unwrap_or(0),
            })
        }

        pub fn describe(&mut self, row: &RawRow) -> (String, ProcessMeta) {
            if !row.readable {
                return (
                    truncate_utf8(row.comm.clone(), MAX_NAME_BYTES),
                    ProcessMeta::default(),
                );
            }
            let base = format!("/proc/{}", row.pid);
            let link = |name: &str| {
                fs::read_link(format!("{base}/{name}"))
                    .ok()
                    .map(|path| truncate_utf8(path.to_string_lossy().into_owned(), MAX_PATH_BYTES))
            };
            let argv = fs::read(format!("{base}/cmdline"))
                .map(|bytes| {
                    bytes
                        .split(|byte| *byte == 0)
                        .filter(|arg| !arg.is_empty())
                        .map(|arg| String::from_utf8_lossy(arg).into_owned())
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            let thread_id = fs::read(format!("{base}/environ"))
                .ok()
                .and_then(|bytes| thread_marker(bytes.split(|byte| *byte == 0)));
            let meta = ProcessMeta {
                exe_path: link("exe"),
                command: command_from_argv(&argv),
                cwd: link("cwd"),
                thread_id,
                responsible_pid: None,
            };
            (truncate_utf8(row.comm.clone(), MAX_NAME_BYTES), meta)
        }
    }
}

// ---------------------------------------------------------------------------
// Windows and other hosts: the sysinfo process table.
// ---------------------------------------------------------------------------

#[cfg(not(any(target_os = "macos", target_os = "linux")))]
mod platform {
    use super::{
        MAX_NAME_BYTES, MAX_PATH_BYTES, MemoryMetric, ProcessMeta, RawRow, command_from_argv,
    };
    use crate::truncate_utf8;
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System, UpdateKind};

    #[cfg(target_os = "windows")]
    pub const MEMORY_METRIC: MemoryMetric = MemoryMetric::Private;
    #[cfg(not(target_os = "windows"))]
    pub const MEMORY_METRIC: MemoryMetric = MemoryMetric::Resident;

    pub struct Platform {
        system: System,
    }

    impl Platform {
        pub fn new() -> Self {
            Self {
                system: System::new(),
            }
        }

        pub fn rows(&mut self) -> Vec<RawRow> {
            self.system.refresh_processes_specifics(
                ProcessesToUpdate::All,
                true,
                ProcessRefreshKind::nothing()
                    .with_cpu()
                    .with_memory()
                    .with_exe(UpdateKind::OnlyIfNotSet)
                    .with_cmd(UpdateKind::OnlyIfNotSet)
                    .without_tasks(),
            );
            self.system
                .processes()
                .iter()
                .map(|(pid, process)| RawRow {
                    pid: pid.as_u32(),
                    ppid: process.parent().map(Pid::as_u32).unwrap_or(0),
                    start_time_ms: process.start_time().saturating_mul(1_000),
                    uid: None,
                    comm: process.name().to_string_lossy().into_owned(),
                    readable: true,
                    cpu_time_ms: process.accumulated_cpu_time(),
                    child_cpu_time_ms: 0,
                    // sysinfo 0.39 maps virtual_memory to PrivateUsage on Windows.
                    memory_bytes: if cfg!(target_os = "windows") {
                        process.virtual_memory()
                    } else {
                        process.memory()
                    },
                })
                .collect()
        }

        pub fn describe(&mut self, row: &RawRow) -> (String, ProcessMeta) {
            let process = self.system.process(Pid::from_u32(row.pid));
            let argv = process
                .map(|process| {
                    process
                        .cmd()
                        .iter()
                        .map(|arg| arg.to_string_lossy().into_owned())
                        .collect::<Vec<_>>()
                })
                .unwrap_or_default();
            let meta = ProcessMeta {
                exe_path: process
                    .and_then(|process| process.exe())
                    .map(|path| truncate_utf8(path.to_string_lossy().into_owned(), MAX_PATH_BYTES)),
                command: command_from_argv(&argv),
                ..ProcessMeta::default()
            };
            (truncate_utf8(row.comm.clone(), MAX_NAME_BYTES), meta)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(pid: u32, start_time_ms: u64, comm: &str) -> RawRow {
        RawRow {
            pid,
            ppid: 1,
            start_time_ms,
            uid: Some(501),
            comm: comm.to_owned(),
            readable: true,
            cpu_time_ms: 10,
            child_cpu_time_ms: 0,
            memory_bytes: 1_024,
        }
    }

    #[test]
    fn sample_includes_this_process_and_reports_the_platform_metric() {
        let mut sampler = MachineSampler::new();
        let sample = sampler.sample("platform");
        let me = sample
            .processes
            .iter()
            .find(|p| p.pid == std::process::id())
            .unwrap();
        assert!(me.readable && me.memory_bytes > 0);
        #[cfg(target_os = "windows")]
        assert_eq!(sample.memory_metric, MemoryMetric::Private);
        #[cfg(target_os = "linux")]
        {
            assert_eq!(sample.memory_metric, MemoryMetric::Resident);
            for other in sample.processes.iter().filter(|p| p.uid != me.uid) {
                assert!(!other.readable);
                assert_eq!(other.memory_bytes, 0);
                assert!(other.meta.as_ref().is_none_or(|m| m.command.is_none()));
            }
        }
    }

    #[test]
    fn converts_mach_ticks_with_the_host_timebase() {
        // Apple silicon: 125/3 ns per tick. 24_000_000 ticks = 1 s.
        assert_eq!(mach_ticks_to_ms(24_000_000, 125, 3), 1_000);
        // The probe's reaped 0.5 s child: 11_730_281 ticks = 488 ms.
        assert_eq!(mach_ticks_to_ms(11_730_281, 125, 3), 488);
        // Intel: ticks are nanoseconds.
        assert_eq!(mach_ticks_to_ms(1_500_000_000, 1, 1), 1_500);
        // No overflow at the extremes: u64::MAX ticks is about 24 years of CPU.
        assert_eq!(mach_ticks_to_ms(u64::MAX, 125, 3), 768_614_336_404_564);
        assert_eq!(mach_ticks_to_ms(10, 1, 0), 0);
    }

    #[test]
    fn converts_proc_clock_ticks() {
        assert_eq!(clock_ticks_to_ms(250, 100), 2_500);
        assert_eq!(clock_ticks_to_ms(1, 100), 10);
        assert_eq!(clock_ticks_to_ms(5, 0), 0);
    }

    #[test]
    fn parses_procargs2_argv_and_thread_marker() {
        let mut buffer = 3i32.to_ne_bytes().to_vec();
        buffer.extend_from_slice(b"/usr/local/bin/node\0\0\0\0");
        buffer.extend_from_slice(b"node\0server.js\0--port 3000\0");
        buffer
            .extend_from_slice(b"PATH=/usr/bin\0SPECWEAVE_STUDIO_THREAD_ID= thread-42 \0HOME=/x\0");
        buffer.extend_from_slice(b"\0\0ptr_munge=abc\0");

        let (argv, marker) = parse_procargs2(&buffer).expect("parsed");
        assert_eq!(argv, ["node", "server.js", "--port 3000"]);
        assert_eq!(marker.as_deref(), Some("thread-42"));
        assert_eq!(
            command_from_argv(&argv).as_deref(),
            Some("node server.js --port 3000")
        );
    }

    #[test]
    fn ignores_markers_outside_the_environment_and_empty_values() {
        // The marker text inside argv is not an environment entry.
        let mut buffer = 1i32.to_ne_bytes().to_vec();
        buffer.extend_from_slice(b"/bin/sh\0SPECWEAVE_STUDIO_THREAD_ID=argv\0");
        buffer.extend_from_slice(b"SPECWEAVE_STUDIO_THREAD_ID=  \0\0");
        let (argv, marker) = parse_procargs2(&buffer).expect("parsed");
        assert_eq!(argv, ["SPECWEAVE_STUDIO_THREAD_ID=argv"]);
        assert_eq!(marker, None);
        // Truncated and hardened-runtime buffers parse without panicking.
        assert!(parse_procargs2(&[1, 0]).is_none());
        let (argv, marker) = parse_procargs2(&2i32.to_ne_bytes()).unwrap_or_default();
        assert!(argv.is_empty() && marker.is_none());
    }

    #[test]
    fn truncates_commands_to_the_contract_limit() {
        let argv = vec!["é".repeat(400)];
        let command = command_from_argv(&argv).expect("command");
        assert!(command.len() <= MAX_COMMAND_BYTES);
        assert!(command.chars().count() <= 512);
        assert_eq!(command_from_argv(&[String::new()]), None);
    }

    #[test]
    fn parses_proc_stat_with_spaces_and_parentheses_in_comm() {
        let line = "4242 (Web Content (x) 1) S 4100 4242 4100 0 -1 4194560 1200 0 0 0 \
                    350 120 40 -2 20 0 12 0 987654 123456789 2048 18446744073709551615";
        let stat = parse_proc_stat(line).expect("stat");
        assert_eq!(
            stat,
            ProcStat {
                comm: "Web Content (x) 1".to_owned(),
                ppid: 4100,
                kernel_thread: false,
                utime: 350,
                stime: 120,
                cutime: 40,
                cstime: 0,
                starttime: 987_654,
            }
        );
        assert!(
            parse_proc_stat(&line.replace("4194560", "2097152"))
                .unwrap()
                .kernel_thread
        );
        assert!(parse_proc_stat("12 (truncated) S 1").is_none());
    }

    #[test]
    fn parses_proc_status_stat_and_statm() {
        let status = "Name:\tbash\nUid:\t1000\t1001\t1000\t1000\nGid:\t100\t100\t100\t100\n";
        assert_eq!(parse_status_uid(status), Some(1_001));
        assert_eq!(parse_status_uid("Name: x\n"), None);
        assert_eq!(
            parse_boot_time_secs("cpu  1 2 3\nbtime 1765900000\nprocesses 9\n"),
            Some(1_765_900_000)
        );
        assert_eq!(
            parse_statm_resident_pages("5000 1234 300 1 0 800 0\n"),
            Some(1_234)
        );
        let environ = b"A=1\0SPECWEAVE_STUDIO_THREAD_ID=t-1\0";
        assert_eq!(
            thread_marker(environ.split(|byte| *byte == 0)).as_deref(),
            Some("t-1")
        );
    }

    #[test]
    fn sends_meta_once_per_identity_and_again_after_reuse_or_exec() {
        let mut seen = HashMap::new();
        let mut describe_calls = Vec::new();
        let mut describe = |row: &RawRow| {
            describe_calls.push(row.pid);
            (
                format!("name-{}", row.comm),
                ProcessMeta {
                    exe_path: Some(format!("/bin/{}", row.comm)),
                    ..ProcessMeta::default()
                },
            )
        };
        let mut run = |seen: &mut HashMap<u32, SeenIdentity>, rows: &[RawRow]| {
            let mut previous = std::mem::take(seen);
            let mut next = HashMap::new();
            let out = rows
                .iter()
                .map(|row| resolve_identity(&mut previous, &mut next, row, &mut describe))
                .collect::<Vec<_>>();
            *seen = next;
            out
        };

        let first = run(&mut seen, &[raw(10, 1_000, "zsh"), raw(11, 2_000, "node")]);
        assert!(first.iter().all(|(_, meta)| meta.is_some()));

        let second = run(&mut seen, &[raw(10, 1_000, "zsh"), raw(11, 2_000, "node")]);
        assert!(second.iter().all(|(_, meta)| meta.is_none()));
        assert_eq!(second[0].0, "name-zsh");

        // pid 11 exits; pid 10 execs (same start, new comm); pid 11 is reused.
        let third = run(&mut seen, &[raw(10, 1_000, "git")]);
        assert_eq!(third[0].0, "name-git");
        assert!(third[0].1.is_some());
        assert!(!seen.contains_key(&11), "dead pids leave the seen set");
        let fourth = run(&mut seen, &[raw(10, 1_000, "git"), raw(11, 9_000, "node")]);
        assert!(fourth[0].1.is_none());
        assert!(fourth[1].1.is_some());
        drop(run);
        assert_eq!(describe_calls, [10, 11, 10, 11]);
    }

    #[test]
    fn serializes_rows_without_absent_optional_fields() {
        let row = MachineProcessRow {
            pid: 7,
            ppid: 1,
            start_time_ms: 5,
            name: "x".to_owned(),
            readable: false,
            cpu_time_ms: 0,
            child_cpu_time_ms: 0,
            memory_bytes: 0,
            uid: None,
            meta: Some(ProcessMeta::default()),
        };
        let json = serde_json::to_string(&row).expect("json");
        assert_eq!(
            json,
            r#"{"pid":7,"ppid":1,"startTimeMs":5,"name":"x","readable":false,"cpuTimeMs":0,"childCpuTimeMs":0,"memoryBytes":0,"meta":{}}"#
        );
        let host = HostTotals {
            cpu_count: 8,
            cpu_utilization: None,
            total_memory_bytes: 1,
            available_memory_bytes: 1,
        };
        assert!(
            serde_json::to_string(&host)
                .expect("json")
                .contains(r#""cpuUtilization":null"#)
        );
        assert_eq!(normalize_utilization(150.0), Some(1.0));
        assert_eq!(normalize_utilization(f32::NAN), None);
    }

    #[test]
    fn rejects_kinfo_buffers_of_another_layout() {
        assert!(kinfo::parse(&[0u8; kinfo::SIZE + 1]).is_none());
        assert_eq!(kinfo::parse(&[]), Some(Vec::new()));
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn kinfo_table_matches_bsd_info_for_this_process() {
        let me = std::process::id();
        let table = platform::kinfo_table().expect("kinfo layout matches this host");
        let record = table
            .iter()
            .find(|record| record.pid == me)
            .expect("own pid listed");
        let info = platform::bsd_info(me as libc::pid_t).expect("own bsd info");
        assert_eq!(record.ppid, info.pbi_ppid);
        assert_eq!(record.uid, info.pbi_uid);
        assert_eq!(
            record.start_time_ms,
            info.pbi_start_tvsec * 1_000 + info.pbi_start_tvusec / 1_000
        );
        // Other users' processes (launchd is root) are listed too.
        assert!(
            table
                .iter()
                .any(|record| record.pid == 1 && record.uid == 0)
        );
    }

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    #[test]
    fn credits_cpu_of_reaped_children_to_the_parent() {
        let mut sampler = MachineSampler::new();
        let me = std::process::id();
        let before = sampler.sample("before");
        let own = |event: &MachineSnapshotEvent| {
            event
                .processes
                .iter()
                .find(|row| row.pid == me)
                .map(|row| row.child_cpu_time_ms)
                .expect("own row")
        };
        let child_before = own(&before);
        let status = std::process::Command::new("/bin/sh")
            .args(["-c", "i=0; while [ $i -lt 200000 ]; do i=$((i+1)); done"])
            .status()
            .expect("child ran");
        assert!(status.success());
        let after = sampler.sample("after");
        assert!(own(&after) > child_before, "reaped child CPU is counted");
        assert!(after.host.cpu_utilization.is_some());
        assert!(before.host.cpu_utilization.is_none());
        let own_row = after
            .processes
            .iter()
            .find(|row| row.pid == me)
            .expect("own");
        assert!(own_row.readable && own_row.memory_bytes > 0 && own_row.meta.is_none());
    }
}
