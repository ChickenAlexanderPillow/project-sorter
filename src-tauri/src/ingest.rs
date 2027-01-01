//! Durable, source-preserving media collection for Pepper's ingest workspace.
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{fs, io::{Read, Write}, path::{Path, PathBuf}};
use uuid::Uuid;
#[path = "recording_metadata.rs"]
pub(crate) mod recording_metadata;
#[path = "ingest_session.rs"]
mod session;
#[path = "ingest_snapshot.rs"]
mod snapshot;
#[path = "ingest_live_progress.rs"]
mod live_progress;
#[path="ingest_transfers.rs"]
mod transfers;
#[tauri::command]
pub async fn ingest_copy_session(project_root:String)->Result<Option<session::CopySession>,String>{
    crate::background::run(move||session::read_session(Path::new(&project_root))).await?
}
pub(crate) use recording_metadata::RecordingMetadata;

// Client browsing is read-only. Retained ingest evidence is used only when the
// current file still matches its hash; otherwise only embedded dates are read.
pub(crate) fn client_recording_metadata(root: &Path, paths: &[PathBuf]) -> Vec<(String, Option<RecordingMetadata>)> {
    read_client_recording_metadata(root, paths, false)
}

// Preview grouping needs current durations, not ingest evidence. Probe headers
// directly instead of hashing entire recordings over the NAS to reuse evidence.
pub(crate) fn client_preview_metadata(root: &Path, paths: &[PathBuf]) -> Vec<(String, Option<RecordingMetadata>)> {
    read_client_recording_metadata(root, paths, true)
}

fn read_client_recording_metadata(root: &Path, paths: &[PathBuf], preview_only: bool) -> Vec<(String, Option<RecordingMetadata>)> {
    let evidence = (!preview_only).then(||fs::metadata(manifest_path(root)).ok()).flatten().filter(|m|m.len()<=64*1024*1024)
        .and_then(|_|fs::read(manifest_path(root)).ok())
        .and_then(|bytes|serde_json::from_slice::<Manifest>(&bytes).ok()).unwrap_or_default();
    let mut known = std::collections::HashMap::new();
    for file in &evidence.files {
        if let Some(metadata)=&file.recording_metadata {
            for path in file.destinations.iter().chain(std::iter::once(&file.inbox_path)) {
                known.insert(normalized_path(Path::new(path)),(file,metadata));
            }
        }
    }
    std::thread::scope(|scope| {
        let handles:Vec<_> = paths.chunks((paths.len().max(1)+3)/4).map(|chunk| {
            let known=&known;
            scope.spawn(move || chunk.iter().map(|path| {
                let read=|| {
                    let before=fs::metadata(path).ok()?;
                    let retained=known.get(&normalized_path(path)).filter(|(file,_)|file.size==before.len())
                        .filter(|(file,_)|hash(path).ok().as_deref()==Some(file.sha256.as_str()));
                    let metadata=retained.map(|(file,metadata)|{
                        let mut metadata=(*metadata).clone();
                        if metadata.warning.is_none() && metadata.start_source.as_deref().is_some_and(|s|s.starts_with("filesystem_")) {
                            metadata.warning=file.timestamp_warning.clone();
                        }
                        metadata
                    })
                        .unwrap_or_else(||recording_metadata::read(path,None,None,||Ok(())));
                    let after=fs::metadata(path).ok()?;
                    (before.len()==after.len() && before.modified().ok()==after.modified().ok()).then_some(metadata)
                };
                (path.to_string_lossy().into_owned(),read())
            }).collect::<Vec<_>>())
        }).collect();
        handles.into_iter().flat_map(|handle|handle.join().unwrap_or_default()).collect()
    })
}

#[derive(Clone, Serialize, Deserialize, Default)]
pub struct Manifest {
    pub schema_version: u32,
    pub files: Vec<IngestFile>,
    #[serde(default)]
    pub reviewed_groups: Vec<String>,
    // Shared checkpoint only. File status and a fresh review decide what may run.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub pending_organise: Vec<String>,
}
#[derive(Clone, Serialize, Deserialize)]
pub struct IngestFile {
    pub id: String,
    #[serde(default)]
    pub batch_id: String,
    #[serde(default)]
    pub collected_at: Option<String>,
    #[serde(default)]
    pub newly_collected: bool,
    pub name: String,
    pub source: String,
    #[serde(default)]
    pub source_name: String,
    pub relative_path: String,
    pub inbox_path: String,
    pub role: String,
    pub size: u64,
    pub sha256: String,
    pub source_modified: Option<String>,
    pub source_created: Option<String>,
    pub timestamp_warning: Option<String>,
    #[serde(default)]
    pub recording_metadata: Option<RecordingMetadata>,
    pub status: String,
    #[serde(default)]
    pub group_id: Option<String>,
    pub group_name: Option<String>,
    pub client: Option<String>,
    #[serde(default)]
    pub clients: Vec<String>,
    #[serde(default)]
    pub client_paths: Vec<String>,
    #[serde(default)]
    pub destinations: Vec<String>,
    #[serde(default)]
    pub duplicate_of: Option<String>,
    #[serde(default)]
    pub counterpart_id: Option<String>,
}

struct WriterLease {
    path: PathBuf,
    owner: String,
    handle: Option<fs::File>,
    last_heartbeat: std::sync::Mutex<std::time::Instant>,
}

impl WriterLease {
    fn check_owner(&self) -> Result<(), String> {
        let owner = retry_network_io(|| fs::read_to_string(&self.path)).map_err(|e|e.to_string())?;
        if owner!=self.owner {return Err("The import session changed. Refresh before resuming.".into());}
        Ok(())
    }

    fn heartbeat(&self) -> Result<(), String> {
        let mut last = self.last_heartbeat.lock().unwrap();
        if last.elapsed().as_secs() < 10 { return Ok(()); }
        retry_state_io(|| self.handle.as_ref().unwrap().set_modified(std::time::SystemTime::now()))
            .map_err(|e| format!("Could not refresh the import session: {e}"))?;
        *last = std::time::Instant::now();
        Ok(())
    }
}

impl Drop for WriterLease {
    fn drop(&mut self) {
        drop(self.handle.take());
        // A disconnected SMB client must never delete a replacement owner's lock.
        let _ = retry_state_io(|| {
            if fs::read_to_string(&self.path)? == self.owner {
                fs::remove_file(&self.path)?;
            }
            Ok(())
        });
    }
}
#[path = "ingest_moves.rs"]
mod moves;

fn acquire_lease(root: &Path) -> Result<WriterLease, String> {
    let lease = acquire_named_lease(root,"writer.lock")?;
    moves::recover(root, &lease)?;
    Ok(lease)
}
fn acquire_named_lease(root: &Path, name: &str) -> Result<WriterLease, String> {
    let dir = root.join("_INGEST/state");
    retry_state_io(|| fs::create_dir_all(&dir)).map_err(|e|e.to_string())?;
    let path = dir.join(name);
    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        // Block rename/recovery while the server still has the owner's open handle.
        options.share_mode(1 | 2);
    }
    let mut file = retry_network_io(|| options.open(&path))
        .map_err(|e|format!("Cannot acquire ingest session ({}): {e}",path.display()))?;
    let machine=std::env::var("COMPUTERNAME").unwrap_or_else(|_|"unknown".into());
    let owner=format!("machine={machine}\npid={}\nstarted={}\nid={}\n",std::process::id(),chrono::Utc::now().to_rfc3339(),Uuid::new_v4());
    if let Err(e) = file.write_all(owner.as_bytes()).and_then(|_| retry_network_io(||file.sync_all())) {
        drop(file);
        let _ = retry_state_io(|| {
            let current=fs::read_to_string(&path)?;
            if owner.starts_with(&current){fs::remove_file(&path)?;}
            Ok(())
        });
        return Err(e.to_string());
    }
    Ok(WriterLease { path, owner, handle: Some(file),
        last_heartbeat: std::sync::Mutex::new(std::time::Instant::now()) })
}

// Classification and filing can overlap a short collector commit on SMB.
// Retry that brief contention; keep long-running writers visibly exclusive.
fn acquire_edit_lease(root:&Path)->Result<WriterLease,String>{
    for attempt in 0..20 {
        match acquire_lease(root){
            Ok(lease)=>return Ok(lease),
            Err(error)=>{
                if attempt==19{return Err(error);}
                // The collector may have released the lock after create_new failed.
                if !root.join("_INGEST/state/writer.lock").exists(){return acquire_lease(root);}
                std::thread::sleep(std::time::Duration::from_millis(100));
            }
        }
    }
    unreachable!()
}

fn manifest_path(root: &Path) -> PathBuf { root.join("_INGEST/state/manifest.json") }
fn valid_client_name(name:&str)->bool{let mut parts=Path::new(name).components();matches!(parts.next(),Some(std::path::Component::Normal(_)))&&parts.next().is_none()}
fn valid_client_path(name:&str)->bool{let path=Path::new(name);!path.is_absolute()&&path.components().all(|c|matches!(c,std::path::Component::Normal(_)))&&!name.split(['\\','/']).any(|c|c.is_empty()||c=="_INGEST")}
fn read_manifest(root: &Path) -> Result<Manifest, String> {
    let path = manifest_path(root);
    let bytes = match retry_network_io(|| snapshot::read(&path)) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => {
            let backup = path.with_extension("json.bak");
            match retry_network_io(|| fs::read(&backup)) {
                Ok(bytes) => {
                    let state = serde_json::from_slice(&bytes).map_err(|e|e.to_string())?;
                    atomic_replace(&backup, &path)?;
                    return Ok(state);
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {
                    // A disconnected share must not be mistaken for an empty project.
                    retry_network_io(|| fs::metadata(root)).map_err(|e|e.to_string())?;
                    return Ok(Manifest { schema_version: 1, ..Default::default() });
                }
                Err(e) => return Err(e.to_string()),
            }
        }
        Err(e) => return Err(e.to_string()),
    };
    match serde_json::from_slice(&bytes){Ok(state)=>Ok(state),Err(primary)=>{let backup=path.with_extension("json.bak");if !backup.exists(){return Err(format!("Ingest manifest is invalid and no previous state is available: {primary}"));}let state:Manifest=serde_json::from_slice(&fs::read(&backup).map_err(|e|e.to_string())?).map_err(|backup_error|format!("Current and backup ingest manifests are invalid: {primary}; {backup_error}"))?;atomic_replace(&backup,&path)?;Ok(state)}}
}
fn write_manifest(root: &Path, state: &Manifest) -> Result<(), String> {
    let path = manifest_path(root);
    retry_network_io(|| fs::create_dir_all(path.parent().unwrap())).map_err(|e|e.to_string())?;
    replace_json(&path, state, true)
}

// Only retry private scratch writes. Never replay journal appends or media moves.
fn replace_json(path: &Path, value: &impl Serialize, backup: bool) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(|e|e.to_string())?;
    let temp = path.with_extension(format!("{}.tmp", Uuid::new_v4()));
    let result = retry_network_io(|| {
        let mut f = fs::File::create(&temp)?;
        f.write_all(&bytes)?;
        f.sync_all()?;
        drop(f);
        if backup && path.try_exists()? { fs::copy(path,path.with_extension("json.bak"))?; }
        Ok(())
    }).map_err(|e|e.to_string()).and_then(|_| atomic_replace(&temp,path));
    if result.is_err() {
        let _ = fs::remove_file(&temp);
        // A lost SMB acknowledgement can follow a successful rename.
        if fs::read(path).is_ok_and(|saved| saved == bytes) { return Ok(()); }
    }
    result
}
// Serialize before writing so JSON punctuation never becomes individual SMB writes.
fn write_json(file: &mut fs::File, value: &impl Serialize) -> Result<(), String> {
    let bytes = serde_json::to_vec(value).map_err(|e| e.to_string())?;
    file.write_all(&bytes).map_err(|e| e.to_string())
}

fn append_journal_bytes(root: &Path, bytes: &[u8]) -> Result<(), String> {
    let mut file = retry_network_io(|| fs::OpenOptions::new().create(true).append(true)
        .open(root.join("_INGEST/state/journal.jsonl"))).map_err(|e| e.to_string())?;
    file.write_all(bytes).and_then(|_| retry_network_io(||file.sync_all())).map_err(|e| e.to_string())
}

fn append_journal(root: &Path, event: serde_json::Value) -> Result<(), String> {
    let mut bytes = serde_json::to_vec(&event).map_err(|e| e.to_string())?;
    bytes.push(b'\n');
    append_journal_bytes(root, &bytes)
}
#[cfg(windows)]
fn atomic_replace_once(from:&Path,to:&Path)->std::io::Result<()>{
    use std::os::windows::ffi::OsStrExt;
    let from:Vec<u16>=from.as_os_str().encode_wide().chain(Some(0)).collect();let to:Vec<u16>=to.as_os_str().encode_wide().chain(Some(0)).collect();
    #[link(name="kernel32")] unsafe extern "system" {fn MoveFileExW(existing:*const u16,new:*const u16,flags:u32)->i32;}
    const REPLACE:u32=0x1;const WRITE_THROUGH:u32=0x8;
    let ok=unsafe{MoveFileExW(from.as_ptr(),to.as_ptr(),REPLACE|WRITE_THROUGH)};
    if ok==0{Err(std::io::Error::last_os_error())}else{Ok(())}
}

fn atomic_replace(from:&Path,to:&Path)->Result<(),String>{
    retry_state_io(||atomic_replace_once(from,to))
        .map_err(|e|format!("Could not replace ingest state {} with {}: {e}",to.display(),from.display()))
}

// Readers on Windows/SMB can briefly deny rename/delete sharing. Never retry the
// media copy itself here, or turn a persistent permissions problem into success.
fn retry_network_io<T>(mut operation: impl FnMut() -> std::io::Result<T>) -> std::io::Result<T> {
    for delay in [100, 250, 500, 1000, 2000] {
        match operation() {
            Err(e) if cfg!(windows) && matches!(e.raw_os_error(), Some(53|54|59|64|121|1231|1232)) =>
                std::thread::sleep(std::time::Duration::from_millis(delay)),
            other => return other,
        }
    }
    operation()
}
fn retry_state_io<T>(mut operation:impl FnMut()->std::io::Result<T>)->std::io::Result<T>{
    for attempt in 0..6 {
        match retry_network_io(&mut operation){
            Err(error) if cfg!(windows)&&matches!(error.raw_os_error(),Some(5|32|33))&&attempt<5=>{
                std::thread::sleep(std::time::Duration::from_millis(50*(1<<attempt)));
            }
            result=>return result,
        }
    }
    unreachable!()
}
#[cfg(not(windows))]
fn atomic_replace_once(from:&Path,to:&Path)->std::io::Result<()>{fs::rename(from,to)}
fn hash(path: &Path) -> Result<String, String> { hash_with_lease(path, None) }
#[cfg(test)]
thread_local! {
    static HASH_READS: std::cell::RefCell<Vec<PathBuf>> = const { std::cell::RefCell::new(Vec::new()) };
}
fn hash_with_lease(path: &Path, lease: Option<&WriterLease>) -> Result<String, String> {
    hash_with_progress(path, lease, |_| {})
}
fn hash_with_progress(path: &Path, lease: Option<&WriterLease>, mut progress: impl FnMut(u64)) -> Result<String, String> {
    let input = fs::File::open(path).map_err(|e| e.to_string())?;
    #[cfg(test)]
    HASH_READS.with(|reads| reads.borrow_mut().push(path.to_owned()));
    let mut hash = Sha256::new();
    let mut bytes = 0u64;
    stream_chunks(input, |_| {}, |chunk| {
        hash.update(chunk);
        bytes += chunk.len() as u64;
        progress(bytes);
        if let Some(lease) = lease { lease.heartbeat()?; }
        Ok(())
    })?;
    Ok(format!("{:x}", hash.finalize()))
}
fn timestamp_ns(time:std::time::SystemTime)->Option<String>{time.duration_since(std::time::UNIX_EPOCH).ok().map(|d|d.as_nanos().to_string())}
fn time_from_ns(raw:&str)->Option<std::time::SystemTime>{let ns=raw.parse::<u128>().ok()?;let secs=u64::try_from(ns/1_000_000_000).ok()?;let nanos=(ns%1_000_000_000)as u32;Some(std::time::UNIX_EPOCH+std::time::Duration::new(secs,nanos))}
#[cfg(windows)]
fn preserve_creation_time(path:&Path,time:Option<std::time::SystemTime>)->Option<String>{
    use std::os::windows::{fs::OpenOptionsExt,io::AsRawHandle};
    #[repr(C)]struct FileTime{low:u32,high:u32}
    #[link(name="kernel32")]unsafe extern "system"{fn SetFileTime(file:*mut std::ffi::c_void,creation:*const FileTime,access:*const FileTime,write:*const FileTime)->i32;}
    let Some(time)=time else{return Some("Source creation time is unavailable".into())};
    let ticks=match time.duration_since(std::time::UNIX_EPOCH){Ok(d)=>(d.as_nanos()/100) as u64+116_444_736_000_000_000,Err(_)=>return Some("Source creation time predates the Windows file-time epoch".into())};let ft=FileTime{low:ticks as u32,high:(ticks>>32)as u32};
    let file=match fs::OpenOptions::new().write(true).custom_flags(0x0200_0000).open(path){Ok(f)=>f,Err(e)=>return Some(format!("Could not open copy to preserve creation time: {e}"))};
    if unsafe{SetFileTime(file.as_raw_handle() as *mut _,&ft,std::ptr::null(),std::ptr::null())}==0{Some(format!("Could not preserve source creation time: {}",std::io::Error::last_os_error()))}else{None}
}
#[cfg(not(windows))]
fn preserve_creation_time(_path:&Path,time:Option<std::time::SystemTime>)->Option<String>{if time.is_some(){Some("Destination filesystem creation time could not be set; original value is retained in the manifest".into())}else{Some("Source creation time is unavailable".into())}}
// A Windows read handle without write/delete sharing keeps the original stable
// during the probe, transfer and independent readback. Other platforms and
// incompatible open handles retain the separate source hash.
fn stable_read(path: &Path) -> Option<fs::File> {
    #[cfg(windows)]
    {
        use std::os::windows::fs::OpenOptionsExt;
        const FILE_SHARE_READ: u32 = 1;
        fs::OpenOptions::new().read(true).share_mode(FILE_SHARE_READ).open(path).ok()
    }
    #[cfg(not(windows))]
    { let _ = path; None }
}

fn copy_with_heartbeat(
    source: &Path, dest: &Path, lease: &WriterLease, mut copied: impl FnMut(u64),
) -> Result<String, String> {
    let input = fs::File::open(source).map_err(|e| e.to_string())?;
    let mut output = fs::File::create(dest).map_err(|e| e.to_string())?;
    let mut total = 0u64;
    let write = |chunk: &[u8]| {
        output.write_all(chunk).map_err(|e| e.to_string())?;
        total += chunk.len() as u64;
        copied(total);
        lease.heartbeat()
    };
    let mut hash = Sha256::new();
    stream_chunks(input, |chunk| hash.update(chunk), write)?;
    output.sync_all().map_err(|e| e.to_string())?;
    Ok(format!("{:x}", hash.finalize()))
}

// Copy hashes on the reader thread while the caller writes. Verification
// hashes on the caller while the reader fetches the next chunk from the NAS.
fn stream_chunks(
    mut input: fs::File,
    mut on_read: impl FnMut(&[u8]) + Send,
    mut consume: impl FnMut(&[u8]) -> Result<(), String>,
) -> Result<(), String> {
    const CHUNK: usize = 1024 * 1024;
    if input.metadata().map_err(|e| e.to_string())?.len() < 8 * CHUNK as u64 {
        let mut buf = vec![0; CHUNK];
        loop {
            let n = input.read(&mut buf).map_err(|e| e.to_string())?;
            if n == 0 { break; }
            on_read(&buf[..n]);
            consume(&buf[..n])?;
        }
    } else {
        // Two reusable buffers let I/O overlap SHA-256 in either direction.
        // Dropping the receiver on a consumer failure also releases a blocked reader.
        std::thread::scope(|scope| -> Result<(), String> {
            let (free, buffers) = std::sync::mpsc::sync_channel(2);
            let (ready, chunks) = std::sync::mpsc::sync_channel(2);
            for _ in 0..2 { free.send(vec![0u8; CHUNK]).unwrap(); }
            let reader = scope.spawn(move || -> std::io::Result<()> {
                while let Ok(mut buf) = buffers.recv() {
                    let n = input.read(&mut buf)?;
                    if n == 0 { break; }
                    on_read(&buf[..n]);
                    if ready.send((buf, n)).is_err() { break; }
                }
                Ok(())
            });
            for (buf, n) in chunks {
                consume(&buf[..n])?;
                let _ = free.send(buf);
            }
            reader.join().map_err(|_| "Media reader stopped unexpectedly")?
                .map_err(|e| e.to_string())
        })?;
    }
    Ok(())
}

fn is_ingest_temporary(path:&Path)->bool{if path.extension().and_then(|x|x.to_str())!=Some("partial"){return false;}path.file_stem().and_then(|x|x.to_str()).and_then(|s|s.rsplit_once('.').map(|(_,id)|id.to_string())).and_then(|id|Uuid::parse_str(&id).ok()).is_some()}
#[cfg(windows)]
fn available_space(path:&Path)->Result<u64,String>{
 use std::os::windows::ffi::OsStrExt;let text:Vec<u16>=path.as_os_str().encode_wide().chain(Some(0)).collect();let mut free=0u64;
 #[link(name="kernel32")]unsafe extern "system"{fn GetDiskFreeSpaceExW(path:*const u16,available:*mut u64,total:*mut u64,total_free:*mut u64)->i32;}
 if unsafe{GetDiskFreeSpaceExW(text.as_ptr(),&mut free,std::ptr::null_mut(),std::ptr::null_mut())}==0{Err(std::io::Error::last_os_error().to_string())}else{Ok(free)}
}
#[cfg(unix)]
fn available_space(path:&Path)->Result<u64,String>{
 use std::os::unix::ffi::OsStrExt;let c=std::ffi::CString::new(path.as_os_str().as_bytes()).map_err(|e|e.to_string())?;let mut stat:libc::statvfs=unsafe{std::mem::zeroed()};if unsafe{libc::statvfs(c.as_ptr(),&mut stat)}!=0{return Err(std::io::Error::last_os_error().to_string())}Ok(stat.f_bavail as u64*stat.f_frsize as u64)
}

#[derive(Serialize)]
pub struct LeaseStatus{writing:bool,locked:bool,owner:Option<String>,stale:bool,own:bool,collecting:bool,stopping:bool}
#[derive(Serialize,Deserialize,Clone)]
pub struct IngestProgress{#[serde(default)] transfers:Vec<transfers::Transfer>,pub project_root:String,pub phase:String,pub source:String,pub completed:usize,pub total:usize,#[serde(default)]pub bytes_copied:u64,#[serde(default)]pub file_size:u64,#[serde(default)]pub completed_sources:Vec<String>,pub updated_at:String}
fn write_progress(root:&Path,phase:&str,source:&str,completed:usize,total:usize)->Result<(),String>{
    let previous=fs::read(root.join("_INGEST/state/progress.json")).ok().and_then(|data|serde_json::from_slice::<IngestProgress>(&data).ok());
    let (bytes,size)=previous.as_ref().filter(|p|phase=="verifying"&&p.source==source).map_or((0,0),|p|(p.bytes_copied,p.file_size));
    write_progress_detail(root,phase,source,completed,total,bytes,size,previous.map_or_else(Vec::new,|p|p.completed_sources))
}
fn write_progress_detail(root:&Path,phase:&str,source:&str,completed:usize,total:usize,bytes_copied:u64,file_size:u64,completed_sources:Vec<String>)->Result<(),String>{
    let progress=IngestProgress{transfers:Vec::new(),project_root:root.to_string_lossy().into_owned(),phase:phase.into(),source:source.into(),completed,total,bytes_copied,file_size,completed_sources,updated_at:chrono::Utc::now().to_rfc3339()};
    save_progress(root,&progress)
}
fn save_progress(root:&Path,progress:&IngestProgress)->Result<(),String>{
    let phase=&progress.phase;
    let source=&progress.source;
    let path=root.join("_INGEST/state/progress.json");
    let temp=path.with_extension(format!("{}.tmp",Uuid::new_v4()));
    let result=(||{
        let mut file=fs::File::create(&temp).map_err(|e|e.to_string())?;
        write_json(&mut file, &progress)?;
        file.sync_all().map_err(|e|e.to_string())?;
        drop(file);
        atomic_replace_once(&temp,&path).map_err(|e|e.to_string())
    })();
    if result.is_err(){let _=fs::remove_file(&temp);}
    result.map_err(|e|format!("Could not update ingest progress at {} while {phase} {source}: {e}",path.display()))
}
// Progress is a display hint, not a commit record. A reader/scanner holding this
// sidecar must not stop collection or filing. The next update will try again.
fn report_progress(root:&Path,phase:&str,source:&str,completed:usize,total:usize){
    if root.join("_INGEST/state/collector.lock").exists() && phase=="filing" {return;}
    if let Err(error)=write_progress(root,phase,source,completed,total){
        let _=append_journal(root,serde_json::json!({"action":"progress_update_deferred","at":chrono::Utc::now().to_rfc3339(),"error":error,"progress":live_progress::snapshot(root,phase,source,completed,total,0,0,None)}));
    }
}
fn report_copy_progress(root:&Path,source:&Path,completed:usize,total:usize,bytes_copied:u64,file_size:u64,completed_sources:&[String]){
    if let Err(error)=write_progress_detail(root,"collecting",&source.to_string_lossy(),completed,total,bytes_copied,file_size,completed_sources.to_vec()){
        let _=append_journal(root,serde_json::json!({"action":"progress_update_deferred","at":chrono::Utc::now().to_rfc3339(),"error":error,"progress":live_progress::snapshot(root,"collecting",&source.to_string_lossy(),completed,total,bytes_copied,file_size,Some(completed_sources))}));
    }
}
#[tauri::command]
pub async fn ingest_progress(project_root:String)->Result<Option<IngestProgress>,String>{
    // This is polled while browsing clients. A slow NAS must not block the UI thread.
    tauri::async_runtime::spawn_blocking(move || live_progress::read(Path::new(&project_root)))
        .await.map_err(|error|error.to_string())?
}
#[derive(Serialize)]
pub struct SourceAvailability{pub source:String,pub available:bool}
#[tauri::command]
pub async fn ingest_source_availability(project_root:String)->Result<Vec<SourceAvailability>,String>{
    crate::background::run(move || ingest_source_availability_sync(project_root)).await?
}

pub fn ingest_source_availability_sync(project_root:String)->Result<Vec<SourceAvailability>,String>{let root=PathBuf::from(project_root);let manifest=read_manifest(&root)?;let mut sources:Vec<String>=manifest.files.iter().map(|f|f.source.clone()).collect();sources.sort();sources.dedup();Ok(sources.into_iter().map(|source|SourceAvailability{available:Path::new(&source).exists(),source}).collect())}
#[derive(Serialize,Deserialize,PartialEq)]
pub struct FilingPreview{pub file_id:String,pub name:String,pub role:String,pub client:String,pub destination:String,pub collision:bool,pub issue:Option<String>}
fn role_destination(role:&str)->Option<&'static str>{match role{"Proxy video"=>Some("01_MEDIA/010_VIDEO_PROXY"),"Full-resolution video"=>Some("01_MEDIA/020_VIDEO_RAW"),"Raw audio"=>Some("01_MEDIA/040_AUDIO_RAW"),"Clean audio"=>Some("01_MEDIA/030_AUDIO_CLEAN"),"Music"=>Some("01_MEDIA/060_MUSIC"),"Stills"=>Some("01_MEDIA/050_STILLS"),"Graphics"=>Some("01_MEDIA/070_GRAPHICS"),"Miscellaneous"=>Some("01_MEDIA/080_MISCELLANEOUS"),"Stock"=>Some("01_MEDIA/090_STOCK"),_=>None}}
fn role_purpose(role:&str)->Option<&'static str>{match role{"Proxy video"=>Some("video_proxy"),"Full-resolution video"=>Some("video_raw"),"Raw audio"=>Some("audio_raw"),"Clean audio"=>Some("audio_clean"),"Music"=>Some("music"),"Stills"=>Some("stills"),"Graphics"=>Some("graphics"),"Miscellaneous"=>Some("misc"),"Stock"=>Some("stock"),_=>None}}

fn normalized_path(path: &Path) -> String {
    let normalized = path.to_string_lossy().replace('/', "\\");
    if let Some(unc) = normalized.strip_prefix(r"\\?\UNC\") {
        format!(r"\\{unc}").to_lowercase()
    } else {
        normalized.strip_prefix(r"\\?\").unwrap_or(&normalized).to_lowercase()
    }
}

/// Read-only lookup used by Project Health to recognize a verified copy in
/// this client's standard NAS media folder. It never repairs or writes ingest state.
pub fn filed_media_copies(project_root: &Path, client_relative: &str) -> std::collections::HashMap<String, PathBuf> {
    const MAX_MANIFEST_BYTES: u64 = 64 * 1024 * 1024;
    let mut copies = std::collections::HashMap::new();
    let path = manifest_path(project_root);
    let Ok(metadata) = fs::metadata(&path) else { return copies };
    if metadata.len() > MAX_MANIFEST_BYTES { return copies; }
    let Ok(bytes) = fs::read(path) else { return copies };
    let Ok(manifest) = serde_json::from_slice::<Manifest>(&bytes) else { return copies };
    let client_relative = client_relative.replace('/', "\\").trim_matches('\\').to_lowercase();
    if !valid_client_path(&client_relative) { return copies; }
    for file in manifest.files.iter().filter(|file| file.status == "Filed" && file.client_paths.len() == 1) {
        if file.client_paths[0].replace('/', "\\").trim_matches('\\').to_lowercase() != client_relative || file.destinations.len() != 1 {
            continue;
        }
        let destination_name = Path::new(&file.destinations[0]).file_name();
        let Some(destination_name) = destination_name.filter(|name| matches!(name.to_string_lossy().as_ref(), value if !value.is_empty() && value != "." && value != "..")) else { continue };
        let Some(role_dir) = role_destination(&file.role) else { continue };
        let destination = project_root.join(client_relative_path(&file.client_paths[0])).join(role_dir).join(destination_name);
        let Ok(destination_metadata) = fs::metadata(&destination) else { continue };
        if !destination_metadata.is_file() || destination_metadata.len() != file.size { continue; }
        let source = Path::new(&file.source);
        let source_path = if source.file_name().is_some_and(|name| name.to_string_lossy().eq_ignore_ascii_case(&file.name))
            && Path::new(&file.relative_path).components().count() == 1 {
            source.to_path_buf()
        } else {
            source.join(&file.relative_path)
        };
        copies.insert(normalized_path(&source_path), destination);
    }
    copies
}

fn client_relative_path(path: &str) -> PathBuf {
    path.split(['\\', '/']).filter(|part| !part.is_empty()).collect()
}
#[tauri::command]
pub async fn ingest_preview_filing(project_root:String,eligible_client_paths:Option<Vec<String>>)->Result<Vec<FilingPreview>,String>{
 tauri::async_runtime::spawn_blocking(move||preview_filing_sync(project_root,eligible_client_paths)).await.map_err(|error|error.to_string())?
}
fn preview_filing_sync(project_root:String,eligible_client_paths:Option<Vec<String>>)->Result<Vec<FilingPreview>,String>{
 let root=PathBuf::from(project_root);let state=read_manifest(&root)?;
 preview_assignments(&root, &state, eligible_client_paths.as_deref())
}

fn preview_assignments(
    root: &Path,
    state: &Manifest,
    eligible_client_paths: Option<&[String]>,
) -> Result<Vec<FilingPreview>, String> {
    use std::collections::HashMap;
    // Only reuse routing and folder observations within this one preview.
    let mut directories = HashMap::new();
    let mut routes = HashMap::new();
    let mut used = std::collections::HashSet::new();
    let mut rows = Vec::new();
    let eligible =
        eligible_client_paths.map(|paths| paths.iter().collect::<std::collections::HashSet<_>>());
    for f in state.files.iter().filter(|f| f.status == "Verified") {
        let mut clients = f.clients.clone();
        if clients.is_empty() {
            if let Some(c) = f.client.clone() {
                clients.push(c)
            }
        }
        let role = role_destination(&f.role);
        if !f.client_paths.is_empty() && f.client_paths.len() != clients.len() {
            return Err(format!(
                "Client destination metadata is inconsistent for {}",
                f.name
            ));
        }
        let mut targets: Vec<(String, String)> = clients
            .into_iter()
            .enumerate()
            .map(|(i, c)| (c.clone(), f.client_paths.get(i).cloned().unwrap_or(c)))
            .collect();
        targets.sort_by(|a, b| a.1.cmp(&b.1));
        targets.dedup_by(|a, b| a.1 == b.1);
        let inbox_valid = std::cell::OnceCell::new();
        for (client, relative) in targets {
            if eligible
                .as_ref()
                .is_some_and(|paths| !paths.contains(&relative))
            {
                continue;
            }
            let mut issue = if role.is_none() {
                Some(format!("Choose a role and destination for {}", f.name))
            } else {
                None
            };
            let base = root.join(&relative);
            if client == "_INGEST"
                || !valid_client_name(&client)
                || !valid_client_path(&relative)
                || !*directories
                    .entry(base.clone())
                    .or_insert_with(|| base.is_dir())
            {
                issue = Some(format!("Client is unavailable or invalid: {client}"));
            }
            let legacy_rel = role.unwrap_or("01_MEDIA/080_MISCELLANEOUS");
            let routed_rel = if let Some(purpose) = role_purpose(&f.role) {
                match routes
                    .entry((base.clone(), purpose))
                    .or_insert_with(|| {
                        crate::workspace::destination_for_client_in_config(&base, purpose, None)
                    })
                    .clone()
                {
                    Ok(Some(path)) => path,
                    Ok(None) => legacy_rel.to_string(),
                    Err(error) => {
                        issue = Some(error);
                        legacy_rel.to_string()
                    }
                }
            } else {
                legacy_rel.to_string()
            };
            let mut destination = base.join(&routed_rel).join(&f.name);
            let folder = destination.parent().unwrap();
            if issue.is_none()
                && !*directories
                    .entry(folder.to_owned())
                    .or_insert_with(|| folder.is_dir())
            {
                issue = Some(format!("Destination folder is missing for {client}"));
            }
            // Keep the final review cheap: collection already verified the inbox copy,
            // and filing checks timestamps on moves and SHA-256 on copies.
            // A metadata preflight here catches missing/truncated files
            // without rereading every media byte just to render the review.
            if issue.is_none()
                && !*inbox_valid.get_or_init(|| {
                    fs::metadata(&f.inbox_path)
                        .is_ok_and(|metadata| metadata.is_file() && metadata.len() == f.size)
                })
            {
                issue = Some("Verified inbox copy is missing or changed".into());
            }
            let mut collision = false;
            let mut n = 1;
            loop {
                let already_used = used.contains(&destination.to_string_lossy().to_string());
                if !already_used {
                    match fs::metadata(&destination) {
                        Err(e) if e.kind() == std::io::ErrorKind::NotFound => break,
                        Err(e) => {
                            return Err(format!("Could not check {}: {e}", destination.display()))
                        }
                        Ok(m)
                            if m.is_file()
                                && m.len() == f.size
                                && hash(&destination).ok().as_deref()
                                    == Some(f.sha256.as_str()) =>
                        {
                            break
                        }
                        _ => {}
                    }
                }
                collision = true;
                let stem = Path::new(&f.name)
                    .file_stem()
                    .unwrap_or_default()
                    .to_string_lossy();
                let ext = Path::new(&f.name)
                    .extension()
                    .and_then(|x| x.to_str())
                    .unwrap_or("");
                let suffix = if ext.is_empty() {
                    String::new()
                } else {
                    format!(".{ext}")
                };
                destination = base
                    .join(&routed_rel)
                    .join(format!("{stem} (Ingest {n}){suffix}"));
                n += 1;
            }
            if destination.to_string_lossy().encode_utf16().count() > 32760 {
                issue = Some("Destination path exceeds the Windows path limit".into());
            }
            if issue.is_none() {
                used.insert(destination.to_string_lossy().into_owned());
            }
            rows.push(FilingPreview {
                file_id: f.id.clone(),
                name: f.name.clone(),
                role: f.role.clone(),
                client: client.clone(),
                destination: destination.to_string_lossy().into_owned(),
                collision,
                issue,
            });
        }
    }
    Ok(rows)
}
#[tauri::command]
pub async fn ingest_lease_status(project_root:String)-> Result<LeaseStatus, String> {
    crate::background::run(move || read_lease_status(&project_root)).await?
}

#[cfg(test)]
fn ingest_lease_status_sync(project_root:String)->LeaseStatus{
    read_lease_status(&project_root).unwrap()
}

fn read_lease_status(project_root:&str)->Result<LeaseStatus,String>{
    read_lease_with(project_root, |path| retry_network_io(|| fs::read_to_string(path)), true)
}

fn read_lease_with(project_root:&str,mut read_owner:impl FnMut(&Path)->std::io::Result<String>,retry_missing:bool)->Result<LeaseStatus,String>{
    let root=Path::new(project_root);
    let dir=root.join("_INGEST/state");
    let exists=|name:&str| retry_network_io(||dir.join(name).try_exists()).map_err(|e|e.to_string());
    // A collector can coexist with an organiser. An expired collector must
    // never hide an active writer or offer recovery while that writer works.
    let heartbeat = |name: &str| -> Result<Option<bool>, String> {
        match retry_network_io(|| fs::metadata(dir.join(name)).and_then(|m| m.modified())) {
            Ok(time) => Ok(Some(time.elapsed().is_ok_and(|age| age.as_secs() > 180))),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    };
    let collector = heartbeat("collector.lock")?;
    let writer = heartbeat("writer.lock")?;
    let collecting = collector == Some(false) || (collector.is_some() && writer.is_none());
    let Some(stale) = (if collecting { collector } else { writer }) else {
        retry_network_io(||fs::metadata(root)).map_err(|e|e.to_string())?;
        return Ok(LeaseStatus{writing:false,locked:false,owner:None,stale:false,own:false,collecting:false,stopping:false})
    };
    let path=dir.join(if collecting{"collector.lock"}else{"writer.lock"});
    let owner = match read_owner(&path) {
        Ok(owner) => owner,
        // A short edit can finish between the heartbeat and owner reads.
        // Recheck both locks once, since another writer may already be active.
        Err(e) if retry_missing && e.kind() == std::io::ErrorKind::NotFound =>
            return read_lease_with(project_root, read_owner, false),
        Err(e) => return Err(e.to_string()),
    };
    let machine=std::env::var("COMPUTERNAME").unwrap_or_else(|_|"unknown".into());
    let own=owner.lines().any(|l|l==format!("machine={machine}"))
        && owner.lines().any(|l|l==format!("pid={}",std::process::id()));
    Ok(LeaseStatus{writing:writer.is_some(),locked:true,owner:Some(owner),stale,own,collecting,stopping:collecting&&exists("stop-request")?})
}
#[tauri::command]
pub async fn ingest_recover_stale_lease(project_root:String)-> Result<(), String> {
    crate::background::run(move || ingest_recover_stale_lease_sync(project_root)).await?
}

pub fn ingest_recover_stale_lease_sync(project_root:String)->Result<(),String>{
 let root=PathBuf::from(project_root);
 let status=read_lease_status(&root.to_string_lossy())?;
 if !status.stale { return Err("No inactive ingest session is available for recovery".into()); }
 let path=root.join(if status.collecting{"_INGEST/state/collector.lock"}else{"_INGEST/state/writer.lock"});
 let age=fs::metadata(&path).and_then(|m|m.modified()).and_then(|t|t.elapsed().map_err(std::io::Error::other)).map_err(|e|e.to_string())?;
 if age<std::time::Duration::from_secs(180){return Err("Writer lease heartbeat is recent; recovery is not available yet".into());}
 let claimed=path.with_file_name(format!("writer.recovered.{}.lock",Uuid::new_v4()));fs::rename(&path,&claimed).map_err(|e|format!("Lease changed during recovery; retry: {e}"))?;
 fs::remove_file(&claimed).map_err(|e|e.to_string())?;
 // Only clean partial files while both writers are excluded. A different PC
 // may already be copying or filing other media in this project.
 // Reconcile a pending move even when an old collector lock also remains.
 let _writer=acquire_lease(&root)?;
 let Ok(_collector)=acquire_named_lease(&root,"collector.lock") else {return Ok(())};
 let journal_path=root.join("_INGEST/state/journal.jsonl");let mut pending=std::collections::HashSet::new();
 if let Ok(contents)=fs::read_to_string(&journal_path){for line in contents.lines(){if let Ok(value)=serde_json::from_str::<serde_json::Value>(line){let path=value.get("temp_path").and_then(|v|v.as_str()).map(PathBuf::from);match value.get("action").and_then(|v|v.as_str()){Some("transfer_started")=>if let Some(p)=path{pending.insert(p);},Some("transfer_completed")=>if let Some(p)=path{pending.remove(&p);},_=>{}}}}}
 let canonical_root=root.canonicalize().map_err(|e|e.to_string())?;for temp in pending{if !is_ingest_temporary(&temp){continue;}if let (Ok(parent),Ok(candidate))=(temp.parent().unwrap_or(Path::new(".")).canonicalize(),temp.canonicalize()){if parent.starts_with(&canonical_root)&&candidate.starts_with(&canonical_root){let _=fs::remove_file(candidate);}}}
 append_journal(&root,serde_json::json!({"at":chrono::Utc::now().to_rfc3339(),"action":"stale_lease_recovered"}))
}

#[tauri::command]
pub async fn ingest_load(project_root: String) -> Result<Manifest, String>{
    crate::background::run(move || ingest_load_sync(project_root)).await?
}

pub fn ingest_load_sync(project_root: String) -> Result<Manifest, String>{
    let root = Path::new(&project_root);
    if moves::pending(root).try_exists().map_err(|e| e.to_string())?
        && !root.join("_INGEST/state/writer.lock").try_exists().map_err(|e| e.to_string())? {
        let _writer = acquire_edit_lease(root)?;
        return read_manifest(root);
    }
    read_manifest(root)
}

#[tauri::command]
pub async fn ingest_collect(project_root: String, sources: Vec<String>, append: Option<bool>) -> Result<bool, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let files=crate::media_browser::resolve_paths(sources)?;
        if files.is_empty(){return Err("No supported media files were found.".into());}
        let paths=files.into_iter().map(|f|f.path).collect();
        if append.unwrap_or(false){return transfers::append(Path::new(&project_root),paths);}
        collect_batch(project_root,paths).map(|(_, stopped)| stopped)
    }).await.map_err(|e|e.to_string())?
}

fn source_path_key(path: &Path) -> String {
    let path = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let text = path.to_string_lossy().replace('\\', "/");
    if cfg!(windows) { text.to_lowercase() } else { text }
}

fn same_source_path(a: &Path, b: &Path) -> bool {
    source_path_key(a) == source_path_key(b)
}

#[cfg(test)]
fn collect_sync(project_root: String, sources: Vec<String>) -> Result<Manifest, String> {
    collect_batch(project_root, sources).map(|(state, _)| state)
}

fn collect_batch(project_root: String, sources: Vec<String>) -> Result<(Manifest, bool), String> {
    let root = PathBuf::from(project_root);
    if !root.is_dir() { return Err("Project folder is unavailable".into()); }
    let lease=acquire_named_lease(&root,"collector.lock")?;
    match retry_network_io(||fs::remove_file(root.join("_INGEST/state/stop-request"))) {
        Err(e) if e.kind()!=std::io::ErrorKind::NotFound=>return Err(e.to_string()),
        _=>{}
    }
    session::publish_session(&root,&sources)?;
    let _=write_progress_detail(&root,"inventorying","",0,sources.len(),0,0,Vec::new());
    let result=if sources.iter().any(|s|Path::new(s).is_dir()){
        collect_with_lease(&root,sources,&lease)
    }else{
        transfers::run(&root,sources,&lease)
    };
    let stopped=retry_network_io(||root.join("_INGEST/state/stop-request").try_exists()).map_err(|e|e.to_string())?;
    if let Ok(data)=fs::read(root.join("_INGEST/state/progress.json")){
        if let Ok(previous)=serde_json::from_slice::<IngestProgress>(&data){let _=write_progress_detail(&root,if result.is_err()||stopped{"paused"}else{"complete"},"",previous.completed,previous.total,0,0,previous.completed_sources);}
    }
    result.map(|state| (state, stopped))
}

// Upgrade old records only from their hash-verified originals. The dates saved
// at initial collection remain the filesystem fallback, even if the source was
// subsequently copied or its filesystem timestamps changed.
fn backfill_recording_metadata(root: &Path, state: &mut Manifest, lease: &WriterLease) -> Result<(), String> {
    let reserved = root.join("_INGEST").canonicalize().map_err(|e|e.to_string())?;
    for index in 0..state.files.len() {
        lease.heartbeat()?;
        let file = &state.files[index];
        if file.status == "Filed" || file.recording_metadata.is_some() { continue; }
        let source = PathBuf::from(&file.source);
        let original = if source.is_file() { source } else { source.join(&file.relative_path) };
        let Ok(original) = original.canonicalize() else { continue; };
        if original.starts_with(&reserved) || same_source_path(&original, Path::new(&file.inbox_path)) { continue; }
        let Ok(before) = fs::metadata(&original) else { continue; };
        if !before.is_file() || before.len() != file.size { continue; }
        let guard = stable_read(&original);
        report_progress(root,"metadata",&file.name,index,state.files.len());
        if hash_with_lease(&original,Some(lease)).ok().as_deref() != Some(file.sha256.as_str()) { continue; }
        let metadata = recording_metadata::read(&original, file.source_created.as_deref(), file.source_modified.as_deref(), || lease.heartbeat());
        let Ok(after) = fs::metadata(&original) else { continue; };
        if before.len() != after.len() || before.modified().ok() != after.modified().ok()
            || (guard.is_none() && hash_with_lease(&original,Some(lease)).ok().as_deref() != Some(file.sha256.as_str())) { continue; }
        lease.heartbeat()?;
        // Retry temporary probe failures on a later collection, without replacing
        // existing evidence or making unavailable originals a collection error.
        if metadata.probe_error.is_some() { continue; }
        let id = file.id.clone();
        // Hashing and probing can take minutes. Merge only the new evidence
        // under the writer lease so client edits made meanwhile survive.
        if lease.path.file_name().is_some_and(|n| n == "collector.lock") {
            let _write = acquire_collector_writer(root, lease)?;
            let mut latest = read_manifest(root)?;
            let Some(current) = latest.files.iter_mut().find(|f| f.id == id
                && f.sha256 == file.sha256 && f.status != "Filed"
                && f.recording_metadata.is_none()) else { continue; };
            current.recording_metadata = Some(metadata);
            write_manifest(root, &latest)?;
        } else {
            state.files[index].recording_metadata = Some(metadata);
            write_manifest(root,state)?;
        }
        append_journal(root,serde_json::json!({"action":"recording_metadata_backfilled","at":chrono::Utc::now().to_rfc3339(),"file_id":id,"source":original}))?;
    }
    Ok(())
}

fn collect_with_lease(root: &Path, sources: Vec<String>, _lease: &WriterLease) -> Result<Manifest, String> {
    collect_files(root,sources,_lease,None)
}

fn collect_files(root:&Path,sources:Vec<String>,_lease:&WriterLease,updates:Option<&std::sync::mpsc::Sender<transfers::Event>>)->Result<Manifest,String>{
    collect_files_tracked(root, sources, _lease, updates, &mut |_, _, _| {})
}

// Project Health needs the exact version selected by this collection. Keep the
// read handle alive through identification, or fall back to hashing again.
fn collect_files_tracked(
    root: &Path,
    sources: Vec<String>,
    _lease: &WriterLease,
    updates: Option<&std::sync::mpsc::Sender<transfers::Event>>,
    verified: &mut impl FnMut(&Path, &str, fs::File),
) -> Result<Manifest, String> {
    let phase=|phase:&str,path:&str,completed,total|{
        if let Some(tx)=updates { transfers::update(tx,phase,path,0,0); }
        else { report_progress(root,phase,path,completed,total); }
    };
    let copy_progress=|path:&Path,completed,total,bytes,size,finished:&[String]|{
        if let Some(tx)=updates {
            if completed==0 { transfers::update(tx,"collecting",&path.to_string_lossy(),bytes,size); }
        }else{report_copy_progress(root,path,completed,total,bytes,size,finished);}
    };
    let inbox = root.join("_INGEST/sources");
    // The transfer coordinator creates this once for all its workers.
    if updates.is_none() { fs::create_dir_all(&inbox).map_err(|e| e.to_string())?; }
    let mut state = if updates.is_some(){Manifest::default()}else{read_manifest(root)?};
    let concurrent=_lease.path.file_name().is_some_and(|n|n=="collector.lock");
    if updates.is_none(){backfill_recording_metadata(root, &mut state, _lease)?;}
    let mut total=sources.len();let mut completed=0;let mut completed_sources:Vec<String>=Vec::new();
    for source in sources {
        if concurrent && updates.is_none() && root.join("_INGEST/state/stop-request").exists(){break;}

        let src = PathBuf::from(&source);
        let selected = fs::metadata(&src).map_err(|e| format!("Source is unavailable: {source}: {e}"))?;
        let reserved=root.join("_INGEST");if src.starts_with(&reserved)&&!src.starts_with(&inbox){return Err("Choose files from _INGEST/sources; ingest state files are reserved".into());}
        let id = Uuid::new_v4().to_string(); let batch_dir = inbox.join(&id);
        let selected_root = if selected.is_dir() { src.clone() } else { src.parent().unwrap_or(Path::new(".")).to_path_buf() };
        if src.components().any(|component| component.as_os_str().to_string_lossy().eq_ignore_ascii_case(".pepper")) { return Err("Pepper workspace metadata is not an ingest source.".into()); }
        let candidates: Vec<PathBuf> = if selected.is_file() { if is_ingest_temporary(&src){return Err("Incomplete ingest transfer files cannot be collected".into());}vec![src.clone()] } else {
            let mut found=Vec::new();for entry in walkdir::WalkDir::new(&src).follow_links(false).into_iter().filter_entry(|entry|!entry.path().starts_with(&reserved)&&(entry.depth()==0||!entry.file_type().is_dir()||!entry.file_name().to_string_lossy().eq_ignore_ascii_case(".pepper"))){let entry=entry.map_err(|e|e.to_string())?;if entry.file_type().is_file()&&!is_ingest_temporary(entry.path()){found.push(entry.into_path());}}found
        };
        let required = if selected.is_file() && !src.starts_with(&inbox) { selected.len() } else { candidates.iter().filter(|p|!p.starts_with(&inbox)).try_fold(0u64,|sum,p|fs::metadata(p).map(|m|sum.saturating_add(m.len())).map_err(|e|e.to_string()))? };
        let free=available_space(&inbox)?;if required>free.saturating_sub(free/20){return Err(format!("Not enough destination space: need {required} bytes, have {free} bytes available"));}
        append_journal(&root,serde_json::json!({"action":"source_started","at":chrono::Utc::now().to_rfc3339(),"source":source.clone(),"batch_id":id.clone()}))?;
        total+=candidates.len().saturating_sub(1);
        phase("inventorying",&source,completed,total);
        for original in candidates {
            if concurrent && updates.is_none() && root.join("_INGEST/state/stop-request").exists(){break;}
            if concurrent {state=read_manifest(root)?;}

            if state.files.iter().any(|f|Path::new(&f.inbox_path)==original){continue;}
            let rel = original.strip_prefix(&selected_root).map_err(|e| e.to_string())?;
            let mut dest = batch_dir.join(rel);
            let in_place=original.starts_with(&inbox);

            let before = fs::metadata(&original).map_err(|e| e.to_string())?;
            let modified = before.modified().ok().and_then(timestamp_ns);
            let created_time=before.created().ok();let created = created_time.and_then(timestamp_ns);
            // A different card can have many equal-size clips. Only pre-hash
            // possible retries, resolving aliases before comparing content.
            let guard = if in_place { None } else { stable_read(&original) };
            let original_key = std::cell::LazyCell::new(|| source_path_key(&original));
            let retries: Vec<_> = state.files.iter().filter(|file| {
                file.size == before.len() && (source_path_key(Path::new(&file.source)) == *original_key
                    || source_path_key(&Path::new(&file.source).join(&file.relative_path)) == *original_key)
            }).collect();
            let initial_hash = if guard.is_none() || !retries.is_empty() {
                phase("verifying",&original.to_string_lossy(),completed,total);
                Some(hash_with_lease(&original,Some(_lease))?)
            } else { None };
            if let Some(existing) = retries.into_iter().find(|file| initial_hash.as_ref() == Some(&file.sha256)) {
                let existing_copy=Path::new(&existing.inbox_path);
                let digest=hash_with_lease(existing_copy,Some(_lease)).map_err(|e|format!("Could not verify previously collected copy {}: {e}",existing_copy.display()))?;
                if digest!=existing.sha256{return Err(format!("Previously collected copy has changed: {}",existing_copy.display()));}
                append_journal(&root,serde_json::json!({"action":"source_already_collected","at":chrono::Utc::now().to_rfc3339(),"file_id":existing.id,"source":original}))?;
                if let Some(handle) = guard { verified(&original, &existing.id, handle); }
                completed+=1;completed_sources.push(original.to_string_lossy().into_owned());copy_progress(&original,completed,total,0,before.len(),&completed_sources);
                continue;
            }
            // Probe the original before any copy. Never derive evidence from a destination.
            phase("metadata",&original.to_string_lossy(),completed,total);
            let recording_metadata = Some(recording_metadata::read(&original, created.as_deref(), modified.as_deref(), || _lease.heartbeat()));
            let original_hash;
            let timestamp_warning=if in_place{
                dest=original.clone();
                original_hash=initial_hash.ok_or("Missing in-place source digest")?;
                None
            }else{
                fs::create_dir_all(dest.parent().ok_or("Missing batch directory")?).map_err(|e| e.to_string())?;
                let tmp = dest.with_extension(format!("{}.partial", Uuid::new_v4()));
                append_journal(&root,serde_json::json!({"action":"transfer_started","at":chrono::Utc::now().to_rfc3339(),"temp_path":tmp,"inbox_path":dest,"file_id":Uuid::new_v4().to_string()}))?;
                copy_progress(&original,completed,total,0,before.len(),&completed_sources);
                // The transfer loop is chunked for bounded memory use. Persisting
                // progress for every 1 MiB chunk causes thousands of fsyncs and
                // atomic replacements on multi-gigabyte camera files, so keep
                // the UI responsive while writing progress at a bounded rate.
                let mut last_report_at=std::time::Instant::now();
                let copied_hash=match copy_with_heartbeat(&original, &tmp,&_lease,|bytes|{
                    if last_report_at.elapsed()>=std::time::Duration::from_millis(500) {
                        copy_progress(&original,completed,total,bytes,before.len(),&completed_sources);
                        last_report_at=std::time::Instant::now();
                    }
                }){Ok(digest)=>digest,Err(e)=>{let _=fs::remove_file(&tmp);let _=append_journal(&root,serde_json::json!({"action":"transfer_completed","at":chrono::Utc::now().to_rfc3339(),"temp_path":tmp}));return Err(format!("Could not copy {} from removable media: {e}",original.display()));}};
                copy_progress(&original,completed,total,before.len(),before.len(),&completed_sources);
                phase("verifying",&original.to_string_lossy(),completed,total);
                let after = match fs::metadata(&original) {Ok(metadata)=>metadata,Err(e)=>{let _=fs::remove_file(&tmp);let _=append_journal(&root,serde_json::json!({"action":"transfer_completed","at":chrono::Utc::now().to_rfc3339(),"temp_path":tmp}));return Err(format!("Source became unavailable during collection; the original was preserved: {} ({e})",original.display()));}};
                let copy_recheck=hash_with_lease(&tmp,Some(_lease));
                // Always compare the stream against independent disk readback.
                // Also check the length to catch an early EOF on a guarded read.
                let source_mismatch = initial_hash.as_ref().is_some_and(|h| h != &copied_hash);
                original_hash = copied_hash;
                if before.len()!=after.len() || before.modified().ok()!=after.modified().ok()
                    || !fs::metadata(&tmp).is_ok_and(|m| m.len() == before.len())
                    || source_mismatch || copy_recheck.as_deref()!=Ok(original_hash.as_str()) {
                    let _ = fs::remove_file(&tmp);let _=append_journal(&root,serde_json::json!({"action":"transfer_completed","at":chrono::Utc::now().to_rfc3339(),"temp_path":tmp})); return Err(format!("Source changed during collection; retry: {}", original.display()));
                }
                let mut warning = match before.modified() {Ok(time)=>filetime::set_file_mtime(&tmp,filetime::FileTime::from_system_time(time)).err().map(|e|format!("Could not preserve source modification time: {e}")),Err(_)=>Some("Source modification time is unavailable".into())};
                if let Some(w)=preserve_creation_time(&tmp,created_time){warning=Some(warning.map(|old|format!("{old}; {w}")).unwrap_or(w));}
                if let Err(e)=fs::rename(&tmp,&dest){let _=fs::remove_file(&tmp);let _=append_journal(&root,serde_json::json!({"action":"transfer_completed","at":chrono::Utc::now().to_rfc3339(),"temp_path":tmp}));return Err(e.to_string());}append_journal(&root,serde_json::json!({"action":"transfer_completed","at":chrono::Utc::now().to_rfc3339(),"temp_path":tmp}))?;let _=fs::File::open(&dest).and_then(|f|f.sync_all());warning
            };
            let role = match crate::media_browser::media_kind(&original) {Some("video")=>"Full-resolution video",Some("audio")=>"Raw audio",Some("image")=>"Stills",_=>"Unclassified supporting file"};
            let file_id=Uuid::new_v4().to_string();let duplicate_of=state.files.iter().find(|f|f.sha256==original_hash).map(|f|f.id.clone());
            state.files.push(IngestFile { id:file_id, batch_id:id.clone(), collected_at:Some(chrono::Utc::now().to_rfc3339()), newly_collected:true, name: original.file_name().unwrap_or_default().to_string_lossy().into_owned(), source: source.clone(), source_name:src.file_name().unwrap_or_default().to_string_lossy().into_owned(), relative_path: rel.to_string_lossy().into_owned(), inbox_path: dest.to_string_lossy().into_owned(), role: role.into(), size: before.len(), sha256: original_hash.clone(), source_modified: modified, source_created: created, recording_metadata, timestamp_warning, status: "Verified".into(), group_id: None, group_name: None, client: None, clients:Vec::new(),client_paths:Vec::new(),destinations:Vec::new(),duplicate_of,counterpart_id:None });
            if concurrent {
                // Filing and classification can run while bytes copy. Merge only
                // the new verified file under the short manifest writer lease.
                let added=state.files.pop().unwrap();
                state=commit_collected_file(root,added,_lease)?;
            }else{write_manifest(root,&state)?;}
            append_journal(&root,serde_json::json!({"action":"collected","at":chrono::Utc::now().to_rfc3339(),"file_id":state.files.last().unwrap().id,"sha256":original_hash}))?;
            if let Some(handle) = guard { verified(&original, &state.files.last().unwrap().id, handle); }
            completed+=1;completed_sources.push(original.to_string_lossy().into_owned());copy_progress(&original,completed,total,before.len(),before.len(),&completed_sources);
        }
        append_journal(&root,serde_json::json!({"action":"source_complete","at":chrono::Utc::now().to_rfc3339(),"source":source.clone(),"batch_id":id,"files":completed}))?;
    }
    if updates.is_some(){Ok(state)}else if concurrent {read_manifest(root)}else{write_manifest(root,&state)?;Ok(state)}
}

fn acquire_collector_writer(root: &Path, collector: &WriterLease) -> Result<WriterLease, String> {
    let mut misses = 0;
    loop{match acquire_lease(root){Ok(lease)=>return Ok(lease),Err(error)=>{
        let writer=root.join("_INGEST/state/writer.lock");
        if !retry_network_io(||writer.try_exists()).map_err(|e|e.to_string())?{
            misses+=1;
            if misses>=3{return Err(error);}
            continue;
        }
        misses=0;
        if fs::metadata(&writer).ok().and_then(|m|m.modified().ok()).and_then(|t|t.elapsed().ok()).is_some_and(|age|age>std::time::Duration::from_secs(180)){
            return Err("The manifest writer became inactive. Recover the inactive session, then resume copying.".into());
        }
        collector.heartbeat()?;std::thread::sleep(std::time::Duration::from_millis(100));
    }}}
}

fn commit_collected_file(root:&Path,mut added:IngestFile,collector:&WriterLease)->Result<Manifest,String>{
    let _write = acquire_collector_writer(root, collector)?;
    collector.check_owner()?;
    // Read decisions inside the same lease that publishes the verified file.
    decisions::apply_source_decisions(&read_source_plan(root)?, &mut added)?;
    let mut state=read_manifest(root)?;
    added.duplicate_of=state.files.iter().find(|f|f.sha256==added.sha256).map(|f|f.id.clone());
    state.reviewed_groups.retain(|g|g!="ungrouped");state.files.push(added);
    write_manifest(root,&state)?;Ok(state)
}

/// Only manifest IDs are accepted: callers cannot supply filesystem deletion paths.
#[tauri::command]
pub async fn ingest_delete_collected(project_root:String,file_ids:Vec<String>)->Result<Manifest,String>{
    crate::background::run(move||delete_collected_sync(Path::new(&project_root),file_ids)).await?
}
fn delete_collected_sync(root:&Path,file_ids:Vec<String>)->Result<Manifest,String>{
    if file_ids.is_empty(){return Err("Select at least one collected file".into());}
    let _collector=acquire_named_lease(root,"collector.lock")?;
    let _writer=acquire_lease(root)?;
    let mut state=read_manifest(root)?;
    let ids:std::collections::HashSet<_>=file_ids.into_iter().collect();
    if ids.iter().any(|id|!state.files.iter().any(|file|&file.id==id)){
        return Err("The media selection changed. Refresh and try again.".into());
    }
    let canonical_root=root.canonicalize().map_err(|e|e.to_string())?;
    let inbox=root.join("_INGEST/sources").canonicalize().map_err(|e|e.to_string())?;
    if !inbox.starts_with(&canonical_root){return Err("The project inbox points outside this project".into());}
    let mut paths=Vec::new();
    for file in state.files.iter().filter(|file|ids.contains(&file.id)){
        if file.status=="Filed"||!file.destinations.is_empty(){return Err(format!("{} has already been organised",file.name));}
        let path=Path::new(&file.inbox_path);
        let candidate=match path.canonicalize(){Ok(path)=>path,Err(e) if e.kind()==std::io::ErrorKind::NotFound=>continue,Err(e)=>return Err(e.to_string())};
        if !candidate.starts_with(&inbox)||!candidate.is_file(){return Err(format!("{} is outside the collected media inbox",file.name));}
        // In-place imports are originals, even though they live in the inbox.
        let source=Path::new(&file.source);
        if [source.to_path_buf(),source.join(&file.relative_path)].iter().any(|original|original.canonicalize().is_ok_and(|original|original==candidate)){
            continue;
        }
        if state.files.iter().any(|other|!ids.contains(&other.id)&&Path::new(&other.inbox_path).canonicalize().is_ok_and(|other|other==candidate)){
            return Err(format!("{} shares a collected copy with unselected media",file.name));
        }
        if !paths.contains(&candidate){paths.push(candidate);}
    }
    append_journal(root,serde_json::json!({"action":"remove_collected","at":chrono::Utc::now().to_rfc3339(),"file_ids":ids}))?;
    // Stage removals beside each copy; a failed manifest commit can restore them.
    let mut moved:Vec<(PathBuf,PathBuf)>=Vec::new();
    let result=(||{
        for path in paths {
            let removed=path.with_file_name(format!(".removed-{}",Uuid::new_v4()));
            fs::rename(&path,&removed).map_err(|e|format!("Could not delete collected copy {}: {e}",path.display()))?;
            moved.push((path,removed));
        }
        state.files.retain(|file|!ids.contains(&file.id));
        for file in &mut state.files {
            if file.duplicate_of.as_ref().is_some_and(|id|ids.contains(id)){file.duplicate_of=None;}
            if file.counterpart_id.as_ref().is_some_and(|id|ids.contains(id)){file.counterpart_id=None;}
        }
        state.reviewed_groups.clear();
        write_manifest(root,&state)
    })();
    if let Err(error)=result{
        let mut restore_errors=Vec::new();
        for (original,removed) in moved.iter().rev(){if let Err(e)=fs::rename(removed,original){restore_errors.push(format!("{}: {e}",removed.display()));}}
        return Err(if restore_errors.is_empty(){error}else{format!("{error}. Could not restore staged copies: {}",restore_errors.join("; "))});
    }
    for (_,removed) in moved {fs::remove_file(&removed).map_err(|e|format!("Removed from Collect, but could not clean up {}: {e}",removed.display()))?;}
    Ok(state)
}

#[tauri::command]
pub async fn ingest_save(project_root: String, manifest: Manifest) -> Result<(), String> {
    crate::background::run(move || ingest_save_sync(project_root, manifest)).await?
}

pub fn ingest_save_sync(project_root: String, manifest: Manifest) -> Result<(), String>{
    let root=PathBuf::from(project_root);let _lease=acquire_edit_lease(&root)?;
    let current=read_manifest(&root)?;
    if manifest.files.iter().any(|f|!current.files.iter().any(|c|c.id==f.id)) {return Err("Manifest includes unknown files; refresh ingest state before saving".into());}
    let mut merged=current;
    for f in manifest.files { let Some(old)=merged.files.iter_mut().find(|c|c.id==f.id) else {continue};
        if old.sha256!=f.sha256||old.inbox_path!=f.inbox_path||old.source!=f.source||old.name!=f.name||old.relative_path!=f.relative_path||old.size!=f.size||old.source_modified!=f.source_modified||old.source_created!=f.source_created||old.batch_id!=f.batch_id||old.recording_metadata!=f.recording_metadata {return Err("Original file evidence cannot be edited".into());}
        if !old.destinations.is_empty()&&(old.clients!=f.clients||old.client_paths!=f.client_paths||old.client!=f.client||old.role!=f.role){return Err(format!("{} has already been filed. Reassigning filed media requires the explicit move workflow.",old.name));}
        if old.group_id!=f.group_id||old.group_name!=f.group_name||old.client!=f.client||old.clients!=f.clients||old.client_paths!=f.client_paths||old.role!=f.role||old.newly_collected!=f.newly_collected{append_journal(&root,serde_json::json!({"action":"decision_updated","at":chrono::Utc::now().to_rfc3339(),"file_id":f.id,"from_group":old.group_name.clone(),"to_group":f.group_name.clone(),"clients":f.clients.clone(),"client_paths":f.client_paths.clone(),"role":f.role}))?;}
        old.group_id=f.group_id;old.group_name=f.group_name;old.client=f.client;old.clients=f.clients;old.client_paths=f.client_paths;old.role=f.role;old.newly_collected=f.newly_collected;old.source_name=f.source_name;
    }
    merged.reviewed_groups=manifest.reviewed_groups;
    write_manifest(&root,&merged)
}

#[tauri::command]
pub async fn ingest_file(project_root:String,eligible_client_paths:Option<Vec<String>>)->Result<Manifest,String>{
    let root=PathBuf::from(&project_root);let result=tauri::async_runtime::spawn_blocking(move||file_selected_sync(project_root,eligible_client_paths)).await.map_err(|e|e.to_string())?;
    if !root.join("_INGEST/state/collector.lock").exists(){if let Ok(_lease)=acquire_lease(&root){let _=write_progress(&root,if result.is_ok(){"complete"}else{"paused"},"",1,1);}}result
}
#[tauri::command]
pub async fn ingest_file_ids(project_root:String,file_ids:Vec<String>)->Result<Manifest,String>{
    if file_ids.is_empty(){return Err("Choose at least one staged file to organise".into());}
    let root=PathBuf::from(&project_root);let ids:std::collections::HashSet<String>=file_ids.into_iter().collect();
    let result=tauri::async_runtime::spawn_blocking(move||file_selected_sync_filtered(project_root,None,Some(ids))).await.map_err(|e|e.to_string())?;
    if !root.join("_INGEST/state/collector.lock").exists(){if let Ok(_lease)=acquire_lease(&root){let _=write_progress(&root,if result.is_ok(){"complete"}else{"paused"},"",1,1);}}result
}
#[cfg(test)]
fn file_sync(project_root:String)->Result<Manifest,String>{file_selected_sync(project_root,None)}
fn file_selected_sync(project_root:String,eligible_client_paths:Option<Vec<String>>)->Result<Manifest,String>{
    file_selected_sync_filtered(project_root,eligible_client_paths,None)
}
fn file_selected_sync_filtered(project_root:String,eligible_client_paths:Option<Vec<String>>,eligible_file_ids:Option<std::collections::HashSet<String>>)->Result<Manifest,String>{
    let root=PathBuf::from(project_root);let _lease=acquire_edit_lease(&root)?;let mut state=read_manifest(&root)?;
    file_with_lease(&root, &mut state, eligible_client_paths, eligible_file_ids, &_lease, None, FilingMode::Organise)
}
type FilingChannel = tauri::ipc::Channel<(String, String, usize, f64)>;

#[derive(PartialEq)]
enum FilingMode { Organise, ProjectCopy }

fn file_with_lease(root:&Path, state:&mut Manifest, eligible_client_paths:Option<Vec<String>>, eligible_file_ids:Option<std::collections::HashSet<String>>, _lease:&WriterLease, progress:Option<&FilingChannel>, mode: FilingMode)->Result<Manifest,String>{
    // Keep local review progress separate from a simultaneous collector's shared status.
    let report = |phase:&str, name:&str, done:usize, fraction:f64| {
        if let Some(channel)=progress {
            let _=channel.send((phase.into(),name.into(),done,fraction));
        }
    };
    let total=state.files.iter().filter(|f|f.status=="Verified").map(|f|if f.clients.is_empty(){usize::from(f.client.is_some())}else{f.clients.len()}).sum::<usize>();let mut completed=0usize;
    for i in 0..state.files.len(){
        let f=state.files[i].clone();if f.status=="Filed"||f.status!="Verified"||eligible_file_ids.as_ref().is_some_and(|ids|!ids.contains(&f.id)){continue;}
        let mut names=f.clients.clone();if names.is_empty(){if let Some(c)=f.client.clone(){names.push(c)}}
        if !f.client_paths.is_empty()&&f.client_paths.len()!=names.len(){return Err(format!("Client destination metadata is inconsistent for {}",f.name));}
        let mut targets:Vec<(String,String)>=names.into_iter().enumerate().map(|(i,name)|{let rel=f.client_paths.get(i).cloned().unwrap_or_else(||name.clone());(name,rel)}).collect();
        if targets.is_empty(){continue;}
        targets.sort_by(|a,b|a.1.cmp(&b.1));targets.dedup_by(|a,b|a.1==b.1);let target_count=targets.len();
        let all_targets = targets.clone();
        if let Some(eligible)=eligible_client_paths.as_ref(){targets.retain(|(_,relative)|eligible.contains(relative));}
        if targets.is_empty(){continue;}
        report("Organising",&f.name,completed,0.0);
        let legacy_rel=role_destination(&f.role).ok_or_else(||format!("Choose a media type for {} before organising",f.name))?;
        let source=PathBuf::from(&f.inbox_path);
        let changed = || format!("Inbox file is missing or changed: {}", f.name);
        if !fs::metadata(&source).is_ok_and(|m| m.is_file() && m.len() == f.size) {
            return Err(changed());
        }
        let mut inbox_checked = false;
        let check_inbox = |checked: &mut bool, checked_index: usize| -> Result<(), String> {
            if !*checked {
                report("Checking inbox",&f.name,checked_index,0.0);
                if hash_with_lease(&source, Some(_lease))? != f.sha256 { return Err(changed()); }
                *checked = true;
            }
            Ok(())
        };
        let mut moved = false;
        for (client,relative) in targets{
            if eligible_client_paths.as_ref().is_some_and(|paths|!paths.contains(&relative)){continue;}
            if client.is_empty()||client=="_INGEST"||!valid_client_name(&client)||!valid_client_path(&relative){return Err(format!("Invalid client destination: {client}"));}
            let client_root=root.join(&relative);if !client_root.is_dir(){return Err(format!("Client no longer exists: {client} ({relative})"));}
            if f.destinations.iter().any(|d|Path::new(d).parent().map(|p|p.starts_with(&client_root)).unwrap_or(false)){check_inbox(&mut inbox_checked, completed)?;completed+=1;continue;}
            let rel=if let Some(purpose)=role_purpose(&f.role){crate::workspace::destination_for_client_in_config(&client_root,purpose,None)?.unwrap_or_else(||legacy_rel.to_string())}else{legacy_rel.to_string()};
            let dir=crate::workspace::join_relative(&client_root,&rel);if !dir.is_dir(){return Err(format!("Client destination folder is missing: {}",dir.display()));}
            let canonical_root=root.canonicalize().map_err(|e|e.to_string())?;let canonical_client=client_root.canonicalize().map_err(|e|e.to_string())?;let canonical_dir=dir.canonicalize().map_err(|e|e.to_string())?;
            if !canonical_client.starts_with(&canonical_root)||!canonical_dir.starts_with(&canonical_client){return Err(format!("Destination escapes its project client folder: {}",dir.display()));}
            report_progress(root,"filing",&f.name,completed,total);
            append_journal(&root,serde_json::json!({"action":"file_started","at":chrono::Utc::now().to_rfc3339(),"file_id":f.id,"client":client.clone(),"client_path":relative,"role":f.role}))?;
            if !valid_client_name(&f.name) { return Err("Invalid media filename".into()); }
            let mut dest = dir.join(&f.name);
            let mut n = 1;
            // Existing copies need both digests. Verify the inbox first so the
            // matching destination read is also the final verification.
            let reuse = loop {
                if !dest.try_exists().map_err(|e| e.to_string())? { break false; }
                if fs::metadata(&dest).is_ok_and(|m| m.is_file() && m.len() == f.size) {
                    check_inbox(&mut inbox_checked, completed)?;
                    if hash_with_lease(&dest, Some(_lease)).ok().as_deref() == Some(&f.sha256) {
                        break true;
                    }
                }
                let stem = Path::new(&f.name).file_stem().unwrap_or_default().to_string_lossy();
                let ext = Path::new(&f.name).extension().and_then(|x| x.to_str()).unwrap_or("");
                let suffix = if ext.is_empty() { String::new() } else { format!(".{ext}") };
                dest = dir.join(format!("{stem} (Ingest {n}){suffix}"));
                n += 1;
            };
            if dest.to_string_lossy().encode_utf16().count()>32760{return Err(format!("Destination path is too long: {}",dest.display()));}
            if !reuse && mode == FilingMode::Organise
                && moves::can_move(root, state, i, &all_targets, &relative, &f.destinations, _lease)?
            {
                report("Moving", &f.name, completed, 0.0);
                let mut last = std::time::Instant::now();
                moved = moves::file(root, state, i, &dest, _lease, |bytes| {
                    if bytes == 0 || last.elapsed().as_millis() >= 250 {
                        report("Checking file", &f.name, completed, bytes as f64 / f.size.max(1) as f64);
                        last = std::time::Instant::now();
                    }
                })?;
            }
            if !reuse && !moved {
                let free=available_space(&dir)?;
                if f.size>free.saturating_sub(free/50){return Err(format!("Not enough destination space for {}",f.name));}
                let tmp=dest.with_extension(format!("{}.partial",Uuid::new_v4()));
                append_journal(&root,serde_json::json!({"action":"transfer_started","at":chrono::Utc::now().to_rfc3339(),"temp_path":tmp.to_string_lossy(),"file_id":f.id,"client":client.clone()}))?;
                let mut last=std::time::Instant::now();
                report("Copying",&f.name,completed,0.0);
                let result = copy_with_heartbeat(&source,&tmp,_lease,|bytes|{
                    if progress.is_some() && last.elapsed().as_millis()>=250 {
                        report("Copying",&f.name,completed,bytes as f64/f.size.max(1) as f64);
                        last=std::time::Instant::now();
                    }
                }).and_then(|digest| if digest == f.sha256 { Ok(()) } else { Err(changed()) });
                if let Err(e) = result {
                    if fs::remove_file(&tmp).is_ok() {
                        let _=append_journal(root,serde_json::json!({"action":"transfer_completed","at":chrono::Utc::now().to_rfc3339(),"temp_path":tmp}));
                    }
                    return Err(e);
                }
                inbox_checked = true;
                if let Some(t) = f.source_modified.as_deref().and_then(time_from_ns) {
                    if let Err(e) = filetime::set_file_mtime(&tmp,filetime::FileTime::from_system_time(t)) {
                        state.files[i].timestamp_warning=Some(format!("Could not preserve filed modification time: {e}"));
                    }
                }
                if let Some(raw) = f.source_created.as_deref().and_then(time_from_ns) {
                    if let Some(w) = preserve_creation_time(&tmp,Some(raw)) { state.files[i].timestamp_warning=Some(w); }
                }
                if let Err(e)=decisions::move_unique(&tmp,&dest){let _=fs::remove_file(&tmp);return Err(e.to_string());}
                append_journal(root,serde_json::json!({"action":"transfer_completed","at":chrono::Utc::now().to_rfc3339(),"temp_path":tmp}))?;
                report("Checking copy",&f.name,completed,1.0);
                if fs::metadata(&dest).map_err(|e|e.to_string())?.len()!=f.size || hash_with_lease(&dest,Some(_lease))?!=f.sha256 {
                    return Err(format!("Final NAS copy could not be verified: {}",dest.display()));
                }
            }
            if !moved {
                state.files[i].destinations.push(dest.to_string_lossy().into_owned());
                write_manifest(root,state)?;
            }
            append_journal(&root,serde_json::json!({"action":"file_committed","at":chrono::Utc::now().to_rfc3339(),"file_id":f.id,"client":client,"client_path":relative,"destination":dest.to_string_lossy()}))?;
            completed+=1;report("Organising",&f.name,completed,0.0);report_progress(&root,"filing",&f.name,completed,total);
            if moved { break; }
        }
        if !moved && state.files[i].destinations.len()>=target_count{state.files[i].status="Filed".into();write_manifest(&root,&state)?;}
    }
    Ok(state.clone())
}

#[derive(Clone, Deserialize)]
pub struct ProjectMediaCopy { pub source: String, pub role: String }
#[derive(Debug, Serialize)]
pub struct ProjectMediaCopyResult { pub copied: usize, pub already_present: usize }

/// A single writer lease covers collection, targeted assignment, and filing.
/// The frontend never saves a snapshot of unrelated import decisions.
#[tauri::command]
pub async fn ingest_copy_project_media(project_root:String, client_path:String, files:Vec<ProjectMediaCopy>)->Result<ProjectMediaCopyResult,String>{
    tauri::async_runtime::spawn_blocking(move||copy_project_media_sync(project_root,client_path,files)).await.map_err(|e|e.to_string())?
}
fn copy_project_media_sync(project_root:String,client_path:String,files:Vec<ProjectMediaCopy>)->Result<ProjectMediaCopyResult,String>{
    let root=PathBuf::from(project_root);
    let result=(||{
        if files.is_empty(){return Err("Choose at least one file to copy".into());}
        let canonical_root=root.canonicalize().map_err(|e|format!("Project folder is unavailable: {e}"))?;
        let client=PathBuf::from(client_path).canonicalize().map_err(|e|format!("Client folder is unavailable: {e}"))?;
        let relative=client.strip_prefix(&canonical_root).map_err(|_|"Client is outside the selected project")?;
        let relative=relative.to_string_lossy().replace('\\',"/");
        if !valid_client_path(&relative){return Err("Choose a client inside the selected project".into());}
        let client_name=client.file_name().ok_or("Invalid client folder")?.to_string_lossy().into_owned();
        let mut unique=std::collections::HashSet::new();
        let mut selected=Vec::new();
        for file in files {
            let source=PathBuf::from(&file.source).canonicalize().map_err(|e|format!("Source is unavailable ({}): {e}",file.source))?;
            if !source.is_file() || crate::media_browser::media_kind(&source).is_none(){return Err(format!("Choose a supported media file: {}",file.source));}
            let role=role_destination(&file.role).ok_or("Choose a valid destination type")?;
            let destination=client.join(role).canonicalize().map_err(|e|format!("Destination folder is unavailable ({role}): {e}"))?;
            if !destination.is_dir() || !destination.starts_with(&client){return Err("Destination is outside the selected client".into());}
            if !unique.insert(normalized_path(&source)){return Err("The same source was selected more than once".into());}
            selected.push((source,file.role));
        }
        let _collector=acquire_named_lease(&root,"collector.lock")?;
        let lease=acquire_lease(&root)?;
        let mut guarded = std::collections::HashMap::new();
        let mut state = collect_files_tracked(
            &root, selected.iter().map(|(p,_)| p.to_string_lossy().into_owned()).collect(),
            &lease, None, &mut |path, id, handle| {
                // Bound open handles even for unusually large selections.
                if guarded.len() < 128 {
                    guarded.insert(path.to_owned(), (id.to_owned(), handle));
                }
            },
        )?;
        let mut ids=std::collections::HashSet::new();
        let mut already_present=0;
        for (source,role) in &selected {
            // Changed content at the same path is a separate collected version.
            let file = if let Some((id, _handle)) = guarded.remove(source) {
                state.files.iter_mut().find(|f| f.id == id)
            } else {
                let digest = hash_with_lease(source, Some(&lease))?;
                state.files.iter_mut().find(|f| f.sha256 == digest &&
                    (same_source_path(Path::new(&f.source), source) ||
                     same_source_path(&Path::new(&f.source).join(&f.relative_path), source)))
            }.ok_or("The staged source could not be identified")?;
            let same_client=file.client_paths.len()==1 && file.client_paths[0].replace('\\',"/").eq_ignore_ascii_case(&relative);
            if (!file.clients.is_empty() || file.client.is_some() || !file.client_paths.is_empty() || !file.destinations.is_empty()) && !same_client {
                return Err(format!("{} is assigned to another client in Import media. Review that assignment before copying.",file.name));
            }
            if !file.destinations.is_empty() && file.role!=*role {return Err(format!("{} is already filed as {}. Keep that destination type or review it in Import media.",file.name,file.role));}
            let expected=client.join(role_destination(role).unwrap()).canonicalize().map_err(|e|e.to_string())?;
            let mut verified=Vec::new();
            for destination in &file.destinations {
                let destination=Path::new(destination);
                if destination.parent().and_then(|p|p.canonicalize().ok()).as_ref()==Some(&expected)
                    && fs::metadata(destination).is_ok_and(|m|m.is_file()&&m.len()==file.size)
                    && hash_with_lease(destination,Some(&lease))?==file.sha256 {verified.push(destination.to_string_lossy().into_owned());}
            }
            verified.truncate(1);
            file.destinations=verified;
            if !file.destinations.is_empty(){already_present+=1;file.status="Filed".into();}
            else{file.status="Verified".into();}
            file.role=role.clone();file.client=Some(client_name.clone());file.clients=vec![client_name.clone()];file.client_paths=vec![relative.clone()];
            ids.insert(file.id.clone());
        }
        write_manifest(&root,&state)?;
        let filed=file_with_lease(&root,&mut state,None,Some(ids.clone()),&lease,None,FilingMode::ProjectCopy)?;
        if filed.files.iter().filter(|f|ids.contains(&f.id)&&f.status=="Filed"&&f.destinations.len()==1).count()!=ids.len(){return Err("Some selected files were not filed. Verified recovery copies remain in Import media.".into());}
        report_progress(&root,"complete","",selected.len(),selected.len());
        Ok(ProjectMediaCopyResult{copied:selected.len()-already_present,already_present})
    })();
    if result.is_err() && root.join("_INGEST/state").is_dir(){if let Ok(_lease)=acquire_lease(&root){report_progress(&root,"paused","",0,0);}}
    result
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn delete_collected_removes_multiple_copies_and_preserves_sources_and_other_media(){
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");fs::create_dir_all(&root).unwrap();
        let sources:Vec<_>=(0..3).map(|n|{let path=temp.path().join(format!("Take_{n}.wav"));fs::write(&path,format!("audio {n}")).unwrap();path}).collect();
        let state=collect_sync(root.to_string_lossy().into_owned(),sources.iter().map(|p|p.to_string_lossy().into_owned()).collect()).unwrap();
        let removed:Vec<_>=state.files[..2].iter().map(|file|file.id.clone()).collect();
        let next=delete_collected_sync(&root,removed).unwrap();
        assert_eq!(next.files.len(),1);
        assert_eq!(next.files[0].id,state.files[2].id);
        for (n,source) in sources.iter().enumerate(){assert_eq!(fs::read(source).unwrap(),format!("audio {n}").as_bytes());}
        for file in &state.files[..2]{assert!(!Path::new(&file.inbox_path).exists());}
        assert!(Path::new(&next.files[0].inbox_path).exists());
        assert_eq!(read_manifest(&root).unwrap().files.len(),1);
    }
    #[test]
    fn delete_collected_rejects_external_paths_filed_media_and_active_collection(){
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");fs::create_dir_all(&root).unwrap();
        let source=temp.path().join("Take.wav");fs::write(&source,b"original").unwrap();
        let mut state=collect_sync(root.to_string_lossy().into_owned(),vec![source.to_string_lossy().into_owned()]).unwrap();
        let ids=vec![state.files[0].id.clone()];let inbox=state.files[0].inbox_path.clone();
        let lease=acquire_named_lease(&root,"collector.lock").unwrap();
        assert!(delete_collected_sync(&root,ids.clone()).is_err());drop(lease);
        state.files[0].inbox_path=source.to_string_lossy().into_owned();write_manifest(&root,&state).unwrap();
        assert!(delete_collected_sync(&root,ids.clone()).err().unwrap().contains("outside"));
        assert_eq!(fs::read(&source).unwrap(),b"original");assert!(Path::new(&inbox).exists());
        state.files[0].inbox_path=inbox;state.files[0].status="Filed".into();write_manifest(&root,&state).unwrap();
        assert!(delete_collected_sync(&root,ids).err().unwrap().contains("organised"));
    }
    #[cfg(windows)]
    #[test]
    fn delete_collected_restores_copies_if_one_is_locked(){
        use std::os::windows::fs::OpenOptionsExt;
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");fs::create_dir_all(&root).unwrap();
        let sources:Vec<_>=(0..2).map(|n|{let path=temp.path().join(format!("Take_{n}.wav"));fs::write(&path,format!("audio {n}")).unwrap();path.to_string_lossy().into_owned()}).collect();
        let state=collect_sync(root.to_string_lossy().into_owned(),sources).unwrap();
        let lock=fs::OpenOptions::new().read(true).share_mode(0).open(&state.files[1].inbox_path).unwrap();
        assert!(delete_collected_sync(&root,state.files.iter().map(|file|file.id.clone()).collect()).is_err());
        drop(lock);
        assert_eq!(read_manifest(&root).unwrap().files.len(),2);
        for file in &state.files{assert_eq!(hash(Path::new(&file.inbox_path)).unwrap(),file.sha256);}
    }
    #[test]
    fn delete_collected_preserves_in_place_originals(){
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");let inbox=root.join("_INGEST/sources/card");
        fs::create_dir_all(&inbox).unwrap();let source=inbox.join("Take.wav");fs::write(&source,b"original").unwrap();
        let state=collect_sync(root.to_string_lossy().into_owned(),vec![source.to_string_lossy().into_owned()]).unwrap();
        let next=delete_collected_sync(&root,vec![state.files[0].id.clone()]).unwrap();
        assert!(next.files.is_empty());assert_eq!(fs::read(source).unwrap(),b"original");
    }

    fn copy_request(source:&Path)->ProjectMediaCopy{ProjectMediaCopy{source:source.to_string_lossy().into_owned(),role:"Raw audio".into()}}
    fn copy_to(root:&Path,client:&Path,files:Vec<ProjectMediaCopy>)->Result<ProjectMediaCopyResult,String>{
        copy_project_media_sync(root.to_string_lossy().into_owned(),client.to_string_lossy().into_owned(),files)
    }
    fn copy_layout(root:&Path)->PathBuf{
        let client=root.join("SEASON 2/Exact_CLIENT_Name");
        fs::create_dir_all(client.join("01_MEDIA/040_AUDIO_RAW")).unwrap();client
    }
    fn exercise_project_copy(root:&Path){
        let local=tempfile::tempdir().unwrap();let source=local.path().join("Take_001.wav");
        let bytes:Vec<u8>=(0..4*1024*1024).map(|i|(i%251)as u8).collect();fs::write(&source,&bytes).unwrap();
        let original=fs::metadata(&source).unwrap();let digest=hash(&source).unwrap();let client=copy_layout(root);
        let dir=client.join("01_MEDIA/040_AUDIO_RAW");fs::write(dir.join("Take_001.wav"),b"Existing media - preserve me").unwrap();
        // Unselected collected media and its assignment must remain unchanged.
        let unrelated=local.path().join("Other.wav");fs::write(&unrelated,b"unrelated").unwrap();
        let mut initial=collect_sync(root.to_string_lossy().into_owned(),vec![unrelated.to_string_lossy().into_owned()]).unwrap();
        initial.files[0].group_name=Some("Keep this group".into());initial.files[0].clients=vec!["Another_client".into()];
        write_manifest(root,&initial).unwrap();let untouched=serde_json::to_value(&initial.files[0]).unwrap();
        let first=copy_to(root,&client,vec![copy_request(&source)]).unwrap();assert_eq!((first.copied,first.already_present),(1,0));
        let state=read_manifest(root).unwrap();assert_eq!(state.files.len(),2);assert_eq!(serde_json::to_value(&state.files[0]).unwrap(),untouched);
        let filed=&state.files[1];assert_eq!(filed.status,"Filed");assert_eq!(filed.client_paths,vec!["SEASON 2/Exact_CLIENT_Name"]);
        let destination=PathBuf::from(&filed.destinations[0]);assert_eq!(hash(&destination).unwrap(),digest);assert_eq!(hash(Path::new(&filed.inbox_path)).unwrap(),digest);
        assert_eq!(fs::read(dir.join("Take_001.wav")).unwrap(),b"Existing media - preserve me");
        assert_eq!(destination.file_name().unwrap(),"Take_001 (Ingest 1).wav");
        let again=copy_to(root,&client,vec![copy_request(&source)]).unwrap();assert_eq!((again.copied,again.already_present),(0,1));assert_eq!(read_manifest(root).unwrap().files.len(),2);
        assert_eq!(filed_media_copies(root,"SEASON 2/Exact_CLIENT_Name").len(),1);
        // Same-length corruption must not be accepted on retry, or overwritten.
        fs::write(&destination,vec![0u8;bytes.len()]).unwrap();
        let repaired=copy_to(root,&client,vec![copy_request(&source)]).unwrap();assert_eq!(repaired.copied,1);
        let repaired_state=read_manifest(root).unwrap();let repaired_file=&repaired_state.files[1];
        assert_ne!(repaired_file.destinations[0],destination.to_string_lossy());assert_eq!(hash(Path::new(&repaired_file.destinations[0])).unwrap(),digest);
        assert_eq!(fs::read(&destination).unwrap(),vec![0u8;bytes.len()]);
        assert_eq!(hash(&source).unwrap(),digest);assert_eq!(fs::metadata(&source).unwrap().modified().unwrap(),original.modified().unwrap());
        assert_eq!(fs::metadata(&source).unwrap().created().ok(),original.created().ok());
        assert!(!root.join("_INGEST/state/writer.lock").exists());
        assert!(!walkdir::WalkDir::new(root).into_iter().flatten().any(|e|is_ingest_temporary(e.path())));
        eprintln!("Verified local -> {}: 4 MiB SHA-256 {digest}; collision preserved; retry reused; corrupt destination recovered; source timestamps unchanged",root.display());
    }
    #[test]
    fn recording_evidence_comes_from_original_is_immutable_and_old_manifests_load() {
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("project");fs::create_dir(&root).unwrap();
        let source=temp.path().join("original.mp4");fs::write(&source,include_bytes!("../../tests/fixtures/recording.mp4")).unwrap();
        let original=fs::read(&source).unwrap();let source_meta=fs::metadata(&source).unwrap();
        let state=collect_sync(root.to_string_lossy().into_owned(),vec![source.to_string_lossy().into_owned()]).unwrap();
        let evidence=state.files[0].recording_metadata.as_ref().unwrap();
        assert_eq!(evidence.start_source.as_deref(),Some("format.creation_time"));
        assert_eq!(evidence.start_ns.as_deref(),Some("1767268800000000000"));
        assert!(evidence.duration_ns.as_ref().unwrap().parse::<u64>().unwrap()>=1_000_000_000);
        assert_eq!(state.files[0].source_created,source_meta.created().ok().and_then(timestamp_ns));
        assert_eq!(fs::read(&source).unwrap(),original);
        assert_eq!(fs::metadata(&source).unwrap().modified().unwrap(),source_meta.modified().unwrap());
        assert_eq!(read_manifest(&root).unwrap().files[0].recording_metadata,state.files[0].recording_metadata);
        let mut edited=state.clone();edited.files[0].recording_metadata.as_mut().unwrap().start_source=Some("filesystem_created".into());
        assert!(ingest_save_sync(root.to_string_lossy().into_owned(),edited).unwrap_err().contains("Original file evidence"));
        let mut legacy=serde_json::to_value(&state).unwrap();legacy["files"][0].as_object_mut().unwrap().remove("recording_metadata");
        let legacy:Manifest=serde_json::from_value(legacy).unwrap();assert!(legacy.files[0].recording_metadata.is_none());
    }

    #[test]
    fn later_collection_upgrades_legacy_originals_without_changing_decisions() {
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("project");fs::create_dir(&root).unwrap();
        let card=temp.path().join("card");fs::create_dir(&card).unwrap();
        let original=card.join("camera.mp4");fs::write(&original,include_bytes!("../../tests/fixtures/recording.mp4")).unwrap();
        let mut first=collect_sync(root.to_string_lossy().into_owned(),vec![card.to_string_lossy().into_owned()]).unwrap();
        first.files[0].recording_metadata=None;
        first.files[0].group_id=Some("manual".into());first.files[0].group_name=Some("Keep interview".into());
        first.files[0].clients=vec!["Keep_PRODUCT".into()];first.files[0].client_paths=vec!["Keep_PRODUCT".into()];
        first.reviewed_groups=vec!["manual".into()];
        let before=serde_json::to_value(&first.files[0]).unwrap();write_manifest(&root,&first).unwrap();
        let later=temp.path().join("recorder.mov");fs::write(&later,include_bytes!("../../tests/fixtures/recording.mp4")).unwrap();
        let next=collect_sync(root.to_string_lossy().into_owned(),vec![later.to_string_lossy().into_owned()]).unwrap();
        assert_eq!(next.files.len(),2);assert_ne!(next.files[0].batch_id,next.files[1].batch_id);
        assert!(next.files.iter().all(|f|f.recording_metadata.as_ref().is_some_and(|m|m.start_ns.is_some()&&m.duration_ns.is_some())));
        let mut after=serde_json::to_value(&next.files[0]).unwrap();after["recording_metadata"]=serde_json::Value::Null;
        assert_eq!(before,after);assert_eq!(next.reviewed_groups,first.reviewed_groups);
        assert_eq!(next.files[0].recording_metadata,read_manifest(&root).unwrap().files[0].recording_metadata);
        let repeated=collect_sync(root.to_string_lossy().into_owned(),vec![original.to_string_lossy().into_owned()]).unwrap();
        assert_eq!(repeated.files.len(),2);assert_eq!(repeated.files[0].recording_metadata,next.files[0].recording_metadata);
    }

    #[test]
    fn client_intervals_use_verified_evidence_and_never_destination_filesystem_dates() {
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("project");fs::create_dir(&root).unwrap();
        let original=temp.path().join("original.mp4");fs::write(&original,include_bytes!("../../tests/fixtures/recording.mp4")).unwrap();
        let mut state=collect_sync(root.to_string_lossy().into_owned(),vec![original.to_string_lossy().into_owned()]).unwrap();
        let copied=root.join("client/01_MEDIA/020_VIDEO_RAW/copy.mp4");fs::create_dir_all(copied.parent().unwrap()).unwrap();fs::copy(&original,&copied).unwrap();
        let metadata=state.files[0].recording_metadata.as_mut().unwrap();metadata.start_source=Some("filesystem_created".into());metadata.start_ns=Some("1700000000000000000".into());
        state.files[0].destinations=vec![copied.to_string_lossy().into_owned()];write_manifest(&root,&state).unwrap();
        assert_eq!(client_recording_metadata(&root,&[copied.clone()])[0].1,state.files[0].recording_metadata);
        let preview=client_preview_metadata(&root,&[copied.clone()])[0].1.clone().unwrap();
        assert_eq!(preview.duration_ns,state.files[0].recording_metadata.as_ref().unwrap().duration_ns);
        assert_eq!(preview.start_source.as_deref(),Some("format.creation_time"));
        state.files[0].timestamp_warning=Some("Check source date".into());write_manifest(&root,&state).unwrap();
        assert!(client_recording_metadata(&root,&[copied.clone()])[0].1.as_ref().unwrap().warning.is_some());
        let external=root.join("client/01_MEDIA/020_VIDEO_RAW/external.mp4");fs::copy(&original,&external).unwrap();
        let result=client_recording_metadata(&root,&[external]);assert_eq!(result[0].1.as_ref().unwrap().start_source.as_deref(),Some("format.creation_time"));
        fs::write(&copied,vec![0;fs::metadata(&copied).unwrap().len() as usize]).unwrap();
        let result=client_recording_metadata(&root,&[copied]);let result=result[0].1.as_ref().unwrap();
        assert!(result.start_ns.is_none());assert!(result.duration_ns.is_none());assert!(result.probe_error.is_some());
    }

    #[test]
    fn legacy_backfill_does_not_infer_from_inbox_or_changed_or_unavailable_originals() {
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("project");fs::create_dir(&root).unwrap();
        let missing=temp.path().join("missing.mp4");let changed=temp.path().join("changed.mp4");
        let in_place=root.join("_INGEST/sources/in-place.mp4");fs::create_dir_all(in_place.parent().unwrap()).unwrap();
        for path in [&missing,&changed,&in_place]{fs::write(path,include_bytes!("../../tests/fixtures/recording.mp4")).unwrap();}
        let mut state=collect_sync(root.to_string_lossy().into_owned(),vec![missing.to_string_lossy().into_owned(),changed.to_string_lossy().into_owned(),in_place.to_string_lossy().into_owned()]).unwrap();
        for file in &mut state.files {file.recording_metadata=None;}
        write_manifest(&root,&state).unwrap();fs::remove_file(&missing).unwrap();
        let mut altered=fs::read(&changed).unwrap();altered[100]^=1;fs::write(&changed,altered).unwrap();
        let later=temp.path().join("later.mp4");fs::write(&later,include_bytes!("../../tests/fixtures/recording.mp4")).unwrap();
        let next=collect_sync(root.to_string_lossy().into_owned(),vec![later.to_string_lossy().into_owned()]).unwrap();
        assert_eq!(next.files.len(),4);assert!(next.files[..3].iter().all(|f|f.recording_metadata.is_none()));
        assert!(next.files[3].recording_metadata.as_ref().unwrap().duration_ns.is_some());
    }

    #[test]
    fn project_copy_verifies_retries_collisions_and_preserves_unrelated_decisions(){
        let temp=tempfile::tempdir().unwrap();exercise_project_copy(temp.path());
    }
    #[test]
    #[ignore = "Writes only generated fixtures in a temporary directory under PEPPER_NAS_TEST_ROOT"]
    fn project_copy_live_nas(){
        let parent=std::env::var("PEPPER_NAS_TEST_ROOT").expect("Set PEPPER_NAS_TEST_ROOT to an existing NAS test parent");
        let temp=tempfile::Builder::new().prefix("Pepper-copy-verification-").tempdir_in(&parent).unwrap();
        exercise_project_copy(temp.path());
    }
    #[test]
    fn project_copy_rejects_wrong_client_and_missing_destination_before_collection(){
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");let client=copy_layout(&root);
        let source=temp.path().join("REC.wav");fs::write(&source,b"recording").unwrap();
        let outside=temp.path().join("outside");fs::create_dir_all(&outside).unwrap();
        assert!(copy_to(&root,&outside,vec![copy_request(&source)]).unwrap_err().contains("outside"));
        let invalid=ProjectMediaCopy{source:source.to_string_lossy().into_owned(),role:"Music".into()};
        assert!(copy_to(&root,&client,vec![invalid]).unwrap_err().contains("unavailable"));
        assert!(!root.join("_INGEST").exists());
        assert!(copy_to(&root,&client,vec![copy_request(&source),copy_request(&source)]).unwrap_err().contains("more than once"));
        assert!(!root.join("_INGEST").exists());
    }
    #[test]
    fn project_copy_refuses_another_clients_filed_media(){
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");let client=copy_layout(&root);
        let other=root.join("Other_client");fs::create_dir_all(other.join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        let source=temp.path().join("REC.wav");fs::write(&source,b"recording").unwrap();
        copy_to(&root,&client,vec![copy_request(&source)]).unwrap();
        assert!(copy_to(&root,&other,vec![copy_request(&source)]).unwrap_err().contains("another client"));
        assert!(!other.join("01_MEDIA/040_AUDIO_RAW/REC.wav").exists());
        assert_eq!(read_manifest(&root).unwrap().files[0].client.as_deref(),Some("Exact_CLIENT_Name"));
    }
    #[test]
    fn project_copy_recovers_a_partially_committed_file_and_rejects_changed_inbox(){
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");let client=copy_layout(&root);
        let source=temp.path().join("REC.wav");fs::write(&source,b"recording").unwrap();
        copy_to(&root,&client,vec![copy_request(&source)]).unwrap();
        let mut state=read_manifest(&root).unwrap();state.files[0].status="Verified".into();write_manifest(&root,&state).unwrap();
        let retry=copy_to(&root,&client,vec![copy_request(&source)]).unwrap();assert_eq!(retry.already_present,1);assert_eq!(read_manifest(&root).unwrap().files[0].status,"Filed");
        fs::write(&state.files[0].inbox_path,b"bad inbox").unwrap();
        assert!(copy_to(&root,&client,vec![copy_request(&source)]).unwrap_err().contains("changed"));
        assert_eq!(fs::read(&source).unwrap(),b"recording");assert!(!root.join("_INGEST/state/writer.lock").exists());
    }
    #[cfg(windows)]
    #[test]
    fn project_copy_handles_windows_destination_failure_then_retries(){
        use std::os::windows::fs::OpenOptionsExt;
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");let client=copy_layout(&root);
        let source=temp.path().join("REC.wav");fs::write(&source,b"recording").unwrap();
        let collected=collect_sync(root.to_string_lossy().into_owned(),vec![source.to_string_lossy().into_owned()]).unwrap();
        let lock=fs::OpenOptions::new().read(true).share_mode(0).open(&collected.files[0].inbox_path).unwrap();
        assert!(copy_to(&root,&client,vec![copy_request(&source)]).is_err());assert!(!client.join("01_MEDIA/040_AUDIO_RAW/REC.wav").exists());
        assert!(!root.join("_INGEST/state/writer.lock").exists());drop(lock);
        assert_eq!(copy_to(&root,&client,vec![copy_request(&source)]).unwrap().copied,1);
    }
    #[test]
    fn collection_preserves_source_and_separates_identical_names() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("show"); fs::create_dir_all(&root).unwrap();
        let a = temp.path().join("card_a"); let b = temp.path().join("card_b");
        fs::create_dir_all(&a).unwrap(); fs::create_dir_all(&b).unwrap();
        let pa=a.join("TAKE001.wav"); let pb=b.join("TAKE001.wav");
        fs::write(&pa,b"audio A").unwrap(); fs::write(&pb,b"audio B").unwrap();
        let before_a=fs::metadata(&pa).unwrap().modified().unwrap(); let before_b=fs::metadata(&pb).unwrap().modified().unwrap();
        let created_a=fs::metadata(&pa).unwrap().created().ok();
        let state=collect_sync(root.to_string_lossy().into_owned(),vec![pa.to_string_lossy().into_owned(),pb.to_string_lossy().into_owned()]).unwrap();
        assert_eq!(state.files.len(),2); assert_ne!(state.files[0].inbox_path,state.files[1].inbox_path);
        assert_eq!(fs::read(&pa).unwrap(),b"audio A"); assert_eq!(fs::read(&pb).unwrap(),b"audio B");
        assert_eq!(fs::metadata(&pa).unwrap().modified().unwrap(),before_a); assert_eq!(fs::metadata(&pb).unwrap().modified().unwrap(),before_b);
        assert_eq!(fs::metadata(&pa).unwrap().created().ok(),created_a);
        assert_eq!(hash(Path::new(&state.files[0].inbox_path)).unwrap(),state.files[0].sha256);
        assert_eq!(hash(Path::new(&state.files[1].inbox_path)).unwrap(),state.files[1].sha256);
        let reopened=read_manifest(&root).unwrap();assert_eq!(reopened.files.len(),2);assert_eq!(reopened.files[0].source_created,state.files[0].source_created);
        let duplicate=collect_sync(root.to_string_lossy().into_owned(),vec![pa.to_string_lossy().into_owned()]).unwrap();assert_eq!(duplicate.files.len(),2);assert_eq!(duplicate.files[0].id,state.files[0].id);
    }

    #[test]
    fn interrupted_collection_resumes_without_duplicates_and_keeps_decisions(){
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");fs::create_dir_all(&root).unwrap();
        let card=temp.path().join("card");fs::create_dir_all(&card).unwrap();
        let a=card.join("A.mp4");let b=card.join("B.wav");fs::write(&a,b"video").unwrap();
        let root_string=root.to_string_lossy().into_owned();let sources=vec![a.to_string_lossy().into_owned(),b.to_string_lossy().into_owned()];
        assert!(collect_sync(root_string.clone(),sources.clone()).is_err());
        let mut partial=read_manifest(&root).unwrap();assert_eq!(partial.files.len(),1);
        partial.files[0].group_id=Some("interview".into());partial.files[0].role="Proxy video".into();write_manifest(&root,&partial).unwrap();
        fs::write(&b,b"audio").unwrap();
        let resumed=collect_sync(root_string.clone(),sources).unwrap();assert_eq!(resumed.files.len(),2);
        assert_eq!(resumed.files[0].id,partial.files[0].id);assert_eq!(resumed.files[0].role,"Proxy video");assert_eq!(resumed.files[0].group_id,partial.files[0].group_id);
        let folder_retry=collect_sync(root_string.clone(),vec![card.to_string_lossy().into_owned()]).unwrap();assert_eq!(folder_retry.files.len(),2);
        fs::write(&a,b"changed video").unwrap();let changed=collect_sync(root_string.clone(),vec![a.to_string_lossy().into_owned()]).unwrap();assert_eq!(changed.files.len(),3);
        let other=temp.path().join("other.mp4");fs::copy(&a,&other).unwrap();let other_copy=collect_sync(root_string,vec![other.to_string_lossy().into_owned()]).unwrap();assert_eq!(other_copy.files.len(),4);assert!(other_copy.files[3].duplicate_of.is_some());
    }

    #[cfg(windows)]
    #[test]
    fn state_replace_recovers_from_a_temporary_windows_reader_lock(){
        use std::os::windows::fs::OpenOptionsExt;
        let temp=tempfile::tempdir().unwrap();let root=temp.path();fs::create_dir_all(root.join("_INGEST/state")).unwrap();
        write_progress(root,"inventorying","card",0,1).unwrap();
        let reader=fs::OpenOptions::new().read(true).share_mode(1).open(root.join("_INGEST/state/progress.json")).unwrap();
        let release=std::thread::spawn(move||{std::thread::sleep(std::time::Duration::from_millis(180));drop(reader);});
        let replacement=root.join("replacement.json");fs::write(&replacement,b"{}").unwrap();
        atomic_replace(&replacement,&root.join("_INGEST/state/progress.json")).unwrap();release.join().unwrap();
        assert_eq!(fs::read(root.join("_INGEST/state/progress.json")).unwrap(),b"{}");
        assert_eq!(fs::read_dir(root.join("_INGEST/state")).unwrap().count(),1);
    }

    #[cfg(windows)]
    #[test]
    fn persistent_progress_lock_reports_operation_and_path_and_cleans_temp(){
        use std::os::windows::fs::OpenOptionsExt;
        let temp=tempfile::tempdir().unwrap();let root=temp.path();fs::create_dir_all(root.join("_INGEST/state")).unwrap();
        write_progress(root,"inventorying","card",0,1).unwrap();
        let _reader=fs::OpenOptions::new().read(true).share_mode(1).open(root.join("_INGEST/state/progress.json")).unwrap();
        let error=write_progress(root,"collecting","REC.wav",0,1).unwrap_err();
        assert!(error.contains("progress.json"));assert!(error.contains("REC.wav"));assert!(error.contains("collecting"));
        assert_eq!(fs::read_dir(root.join("_INGEST/state")).unwrap().count(),1);
    }

    #[cfg(windows)]
    #[test]
    fn collection_completes_while_progress_file_stays_locked(){
        use std::os::windows::fs::OpenOptionsExt;
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");fs::create_dir_all(root.join("_INGEST/state")).unwrap();
        let source=temp.path().join("REC.wav");fs::write(&source,b"audio").unwrap();
        write_progress(&root,"inventorying","card",0,1).unwrap();
        let reader=fs::OpenOptions::new().read(true).share_mode(1).open(root.join("_INGEST/state/progress.json")).unwrap();
        let first=collect_sync(root.to_string_lossy().into_owned(),vec![source.to_string_lossy().into_owned()]).unwrap();
        assert_eq!(first.files.len(),1);assert_eq!(hash(Path::new(&first.files[0].inbox_path)).unwrap(),hash(&source).unwrap());
        let repeated=collect_sync(root.to_string_lossy().into_owned(),vec![source.to_string_lossy().into_owned()]).unwrap();assert_eq!(repeated.files.len(),1);
        assert!(fs::read_to_string(root.join("_INGEST/state/journal.jsonl")).unwrap().contains("progress_update_deferred"));
        drop(reader);report_progress(&root,"complete","card",1,1);
        assert_eq!(tauri::async_runtime::block_on(ingest_progress(root.to_string_lossy().into_owned())).unwrap().unwrap().phase,"complete");
    }

    fn take_hash_reads() -> Vec<PathBuf> {
        HASH_READS.with(|reads| reads.take())
    }

    #[test]
    #[ignore = "Local ingest benchmark with generated equal-size clips"]
    fn measure_ingest_batch() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("show");
        let card = temp.path().join("card");
        fs::create_dir_all(root.join("Client/01_MEDIA/080_MISCELLANEOUS")).unwrap();
        fs::create_dir_all(&card).unwrap();
        for n in 0..6 {
            fs::write(card.join(format!("clip{n}.bin")), vec![n; 32*1024*1024]).unwrap();
        }
        let project = root.to_string_lossy().into_owned();
        let start = std::time::Instant::now();
        let mut state = collect_sync(project.clone(), vec![card.to_string_lossy().into_owned()]).unwrap();
        eprintln!("Collect {:?}, {} standalone hashes", start.elapsed(), take_hash_reads().len());
        assert_eq!(state.files.len(), 6);
        for f in &mut state.files {
            f.client = Some("Client".into());
            f.role = "Miscellaneous".into();
        }
        write_manifest(&root, &state).unwrap();
        let start = std::time::Instant::now();
        for _ in 0..100 {
            let rows = preview_filing_sync(project.clone(), None).unwrap();
            assert_eq!(rows.len(), 6);
            assert!(rows.iter().all(|r| r.issue.is_none()));
        }
        eprintln!("100 previews {:?}", start.elapsed());
        let start = std::time::Instant::now();
        assert!(file_sync(project).unwrap().files.iter().all(|f| f.status == "Filed"));
        eprintln!("Organise {:?}, {} standalone hashes", start.elapsed(), take_hash_reads().len());
    }

    #[cfg(windows)]
    #[test]
    fn guarded_collection_reads_back_only_the_copy_and_rechecks_retries() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("show");
        fs::create_dir_all(&root).unwrap();
        let src = temp.path().join("take.wav");
        fs::write(&src, vec![7u8; 9 * 1024 * 1024 + 13]).unwrap();
        let guard = stable_read(&src).unwrap();
        assert!(fs::OpenOptions::new().write(true).open(&src).is_err());
        assert!(fs::rename(&src, temp.path().join("moved.wav")).is_err());
        drop(guard);
        let lease = acquire_lease(&root).unwrap();
        let import = || collect_with_lease(&root, vec![src.to_string_lossy().into_owned()], &lease).unwrap();
        take_hash_reads();
        let state = import();
        let reads = take_hash_reads();
        assert_eq!(reads.len(), 1, "{reads:?}");
        assert!(is_ingest_temporary(&reads[0]));
        let inbox = PathBuf::from(&state.files[0].inbox_path);
        assert_eq!(fs::read(&inbox).unwrap(), fs::read(&src).unwrap());
        assert_eq!(import().files.len(), 1);
        assert_eq!(take_hash_reads(), vec![src.clone(), inbox]);
        let other = temp.path().join("other.wav");
        fs::copy(&src, &other).unwrap();
        let next = collect_with_lease(&root, vec![other.to_string_lossy().into_owned()], &lease).unwrap();
        assert_eq!(next.files.len(), 2);
        assert_eq!(next.files[1].duplicate_of.as_ref(), Some(&next.files[0].id));
        let reads = take_hash_reads();
        assert_eq!(reads.len(), 1);
        assert!(is_ingest_temporary(&reads[0]));
        let writer = fs::OpenOptions::new().write(true).open(&src).unwrap();
        assert!(stable_read(&src).is_none());
        drop(writer);
    }

    #[cfg(windows)]
    #[test]
    fn project_copy_uses_guarded_version_even_when_the_same_path_changes() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("show");
        let client = copy_layout(&root);
        let src = temp.path().join("take.wav");
        let copy = || copy_to(&root, &client, vec![copy_request(&src)]).unwrap();
        fs::write(&src, b"version1").unwrap();
        take_hash_reads();
        assert_eq!(copy().copied, 1);
        let reads = take_hash_reads();
        assert_eq!(reads.len(), 2, "{reads:?}");
        assert!(is_ingest_temporary(&reads[0]));
        assert!(reads[1].ends_with("take.wav"));
        fs::write(&src, b"version2").unwrap();
        assert_eq!(copy().copied, 1);
        let state = read_manifest(&root).unwrap();
        assert_eq!(state.files.len(), 2);
        assert_eq!(fs::read(&state.files[0].destinations[0]).unwrap(), b"version1");
        assert_eq!(fs::read(&state.files[1].destinations[0]).unwrap(), b"version2");
        fs::write(&src, b"version1").unwrap();
        assert_eq!(copy().already_present, 1);
        assert_eq!(read_manifest(&root).unwrap().files.len(), 2);
    }

    #[test]
    fn filing_stream_checks_before_rename_and_avoids_redundant_reads() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("show");
        let dir = root.join("Client/01_MEDIA/040_AUDIO_RAW");
        fs::create_dir_all(&dir).unwrap();
        let src = temp.path().join("take.wav");
        fs::write(&src, b"original").unwrap();
        let project = root.to_string_lossy().into_owned();
        let mut state = collect_sync(project.clone(), vec![src.to_string_lossy().into_owned()]).unwrap();
        let inbox = PathBuf::from(&state.files[0].inbox_path);
        state.files[0].client = Some("Client".into());
        write_manifest(&root, &state).unwrap();
        let dest = dir.join("take.wav");
        fs::write(&inbox, b"tampered").unwrap();
        filetime::set_file_mtime(&inbox, filetime::FileTime::from_unix_time(1600000000, 0)).unwrap();
        assert!(file_sync(project.clone()).err().unwrap().contains("changed"));
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 0);
        assert!(read_manifest(&root).unwrap().files[0].destinations.is_empty());
        assert_eq!(fs::read(&src).unwrap(), b"original");

        fs::write(&inbox, b"original").unwrap();
        filetime::set_file_mtime(&inbox, filetime::FileTime::from_unix_time(1600000000, 0)).unwrap();
        take_hash_reads();
        let filed = file_sync(project.clone()).unwrap();
        assert_eq!(filed.files[0].status, "Filed");
        let reads = take_hash_reads();
        assert_eq!(reads.len(), 1);
        assert_eq!(reads[0].extension().unwrap(), "moving");
        assert_eq!(fs::read(&dest).unwrap(), b"original");

        assert!(!inbox.exists());
        assert_eq!(Path::new(&filed.files[0].inbox_path), dest);
        // Simulate a previous copy-only run interrupted before manifest commit.
        fs::copy(&dest, &inbox).unwrap();
        write_manifest(&root, &state).unwrap();
        let reused = file_sync(project.clone()).unwrap();
        assert_eq!(reused.files[0].destinations, filed.files[0].destinations);
        assert_eq!(take_hash_reads(), vec![inbox.clone(), dest.clone()]);
        write_manifest(&root, &state).unwrap();
        fs::write(&inbox, b"tampered").unwrap();
        assert!(file_sync(project.clone()).err().unwrap().contains("changed"));
        assert_eq!(fs::read(&dest).unwrap(), b"original");

        fs::write(&inbox, b"original").unwrap();
        filetime::set_file_mtime(&inbox, filetime::FileTime::from_unix_time(1600000000, 0)).unwrap();
        fs::write(&dest, b"different size").unwrap();
        take_hash_reads();
        preview_filing_sync(project.clone(), None).unwrap();
        assert!(take_hash_reads().is_empty());
        file_sync(project).unwrap();
        assert_eq!(take_hash_reads().len(), 1);
        assert_eq!(fs::read(dir.join("take (Ingest 1).wav")).unwrap(), b"original");
        assert_eq!(fs::read(&dest).unwrap(), b"different size");
    }

    #[test]
    fn filing_keeps_inbox_and_routes_shared_audio_without_overwriting(){
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");let inbox=root.join("_INGEST/sources/card");
        let a=root.join("Client_A/01_MEDIA/040_AUDIO_RAW");let b=root.join("Client_B/01_MEDIA/040_AUDIO_RAW");
        fs::create_dir_all(&inbox).unwrap();fs::create_dir_all(&a).unwrap();fs::create_dir_all(&b).unwrap();
        let incoming=inbox.join("REC.wav");fs::write(&incoming,b"recording").unwrap();fs::write(a.join("REC.wav"),b"existing different").unwrap();
        let digest=hash(&incoming).unwrap();let mut state=Manifest{schema_version:1,pending_organise:vec![],files:vec![IngestFile{id:"one".into(),batch_id:"batch".into(),collected_at:None,newly_collected:false,name:"REC.wav".into(),source:"card".into(),source_name:"card".into(),relative_path:"REC.wav".into(),inbox_path:incoming.to_string_lossy().into_owned(),role:"Raw audio".into(),size:9,sha256:digest.clone(),source_modified:None,source_created:None,recording_metadata:None,timestamp_warning:None,status:"Verified".into(),group_id:Some("group-one".into()),group_name:Some("Interview".into()),client:None,clients:vec!["Client_A".into(),"Client_B".into()],client_paths:vec!["Client_A".into(),"Client_B".into()],destinations:vec![],duplicate_of:None,counterpart_id:None}],reviewed_groups:vec![]};
        write_manifest(&root,&state).unwrap();state=file_sync(root.to_string_lossy().into_owned()).unwrap();
        assert_eq!(state.files[0].status,"Filed");assert_eq!(state.files[0].destinations.len(),2);assert!(incoming.exists());
        assert!(state.files[0].destinations.iter().all(|p|hash(Path::new(p)).unwrap()==digest));
        assert!(state.files[0].destinations.iter().any(|p|p.contains("Ingest 1")));
    }

    #[test]
    fn clean_audio_preview_and_filing_use_existing_clean_folder(){
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");
        let source=temp.path().join("REC.wav");fs::write(&source,b"clean recording").unwrap();
        let clean=root.join("Client_A/01_MEDIA/030_AUDIO_CLEAN");let raw=root.join("Client_A/01_MEDIA/040_AUDIO_RAW");
        fs::create_dir_all(&clean).unwrap();fs::create_dir_all(&raw).unwrap();
        let mut state=collect_sync(root.to_string_lossy().into_owned(),vec![source.to_string_lossy().into_owned()]).unwrap();
        state.files[0].role="Clean audio".into();state.files[0].clients=vec!["Client_A".into()];state.files[0].client_paths=vec!["Client_A".into()];
        write_manifest(&root,&state).unwrap();
        let preview=preview_filing_sync(root.to_string_lossy().into_owned(),None).unwrap();assert_eq!(preview.len(),1);assert!(preview[0].issue.is_none());assert_eq!(Path::new(&preview[0].destination),clean.join("REC.wav"));
        let filed=file_sync(root.to_string_lossy().into_owned()).unwrap();
        assert_eq!(filed.files[0].status,"Filed");assert_eq!(fs::read(clean.join("REC.wav")).unwrap(),b"clean recording");assert!(!raw.join("REC.wav").exists());assert!(source.exists());
    }

    #[test]
    fn review_and_organise_leave_unassigned_and_ineligible_media_for_later(){
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");
        let source=temp.path().join("REC.wav");fs::write(&source,b"recording").unwrap();
        let clean=root.join("Client_A/01_MEDIA/030_AUDIO_CLEAN");fs::create_dir_all(&clean).unwrap();
        let mut state=collect_sync(root.to_string_lossy().into_owned(),vec![source.to_string_lossy().into_owned()]).unwrap();
        let mut unavailable=state.files[0].clone();unavailable.id="old-client".into();unavailable.clients=vec!["Old client".into()];unavailable.client_paths=vec!["Old client".into()];
        let mut assigned=state.files[0].clone();assigned.id="assigned".into();assigned.role="Clean audio".into();assigned.clients=vec!["Client_A".into()];assigned.client_paths=vec!["Client_A".into()];
        state.files.push(unavailable);state.files.push(assigned);write_manifest(&root,&state).unwrap();
        let eligible=Some(vec!["Client_A".into()]);
        let preview=preview_filing_sync(root.to_string_lossy().into_owned(),eligible.clone()).unwrap();
        assert_eq!(preview.len(),1);assert_eq!(preview[0].file_id,"assigned");assert_eq!(preview[0].client,"Client_A");
        let filed=file_selected_sync(root.to_string_lossy().into_owned(),eligible).unwrap();
        assert_eq!(filed.files[0].status,"Verified");assert_eq!(filed.files[1].status,"Verified");assert_eq!(filed.files[2].status,"Filed");
        assert!(filed.files[0].destinations.is_empty());assert!(filed.files[1].destinations.is_empty());assert_eq!(filed.files[1].client_paths,vec!["Old client"]);
        assert!(Path::new(&filed.files[0].inbox_path).exists());assert!(source.exists());assert!(clean.join("REC.wav").exists());
        let empty=preview_filing_sync(root.to_string_lossy().into_owned(),Some(vec![])).unwrap();assert!(empty.is_empty());
    }

    #[test]
    fn lease_prevents_a_second_writer_and_backup_recovers_corrupt_manifest(){
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");fs::create_dir_all(&root).unwrap();
        let _lease=acquire_lease(&root).unwrap();assert!(acquire_lease(&root).is_err());drop(_lease);
        let first=Manifest{schema_version:1,pending_organise:vec![],files:vec![],reviewed_groups:vec![]};write_manifest(&root,&first).unwrap();
        let second=Manifest{schema_version:1,pending_organise:vec![],files:vec![],reviewed_groups:vec!["Interview".into()]};write_manifest(&root,&second).unwrap();
        fs::write(manifest_path(&root),b"not json").unwrap();let recovered=read_manifest(&root).unwrap();assert!(recovered.reviewed_groups.is_empty());
    }

    #[test]
    fn lease_refresh_rechecks_both_locks_if_owner_disappears() {
        let temp = tempfile::tempdir().unwrap();
        let dir = temp.path().join("_INGEST/state");
        fs::create_dir_all(&dir).unwrap();
        fs::write(dir.join("collector.lock"), "finished").unwrap();
        let root = temp.path().to_string_lossy();
        let status = read_lease_with(&root, |path| {
            if path.ends_with("collector.lock") {
                fs::remove_file(path)?;
                fs::write(dir.join("writer.lock"), "new writer")?;
            }
            fs::read_to_string(path)
        }, true).unwrap();
        assert!(status.locked && status.writing && !status.collecting);
        assert_eq!(status.owner.as_deref(), Some("new writer"));
        let mut attempts = 0;
        assert!(read_lease_with(&root, |_| {
            attempts += 1;
            Err(std::io::ErrorKind::NotFound.into())
        }, true).is_err());
        assert_eq!(attempts, 2);
    }

    #[test]
    fn live_writer_takes_priority_over_expired_collector() {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path();
        let dir = root.join("_INGEST/state");
        fs::create_dir_all(&dir).unwrap();
        let collector = dir.join("collector.lock");
        let writer = dir.join("writer.lock");
        fs::write(&collector, "machine=old").unwrap();
        fs::write(&writer, "machine=organiser").unwrap();
        let project = root.to_string_lossy();
        let overlap = read_lease_status(&project).unwrap();
        assert!(overlap.collecting && overlap.writing && !overlap.stale);
        assert!(ingest_recover_stale_lease_sync(project.to_string()).is_err());
        filetime::set_file_mtime(&collector, filetime::FileTime::from_unix_time(0,0)).unwrap();
        let status = read_lease_status(&project).unwrap();
        assert!(status.locked && !status.stale && !status.collecting);
        assert_eq!(status.owner.as_deref(), Some("machine=organiser"));
        assert!(ingest_recover_stale_lease_sync(project.to_string()).is_err());
        assert!(collector.exists() && writer.exists());
        fs::remove_file(writer).unwrap();
        assert!(read_lease_status(&project).unwrap().stale);
    }

    #[test]
    fn stale_lease_recovery_removes_only_journaled_partial_files(){
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("show");let source=root.join("_INGEST/sources/card");fs::create_dir_all(&source).unwrap();
        let tmp=source.join("REC.wav.550e8400-e29b-41d4-a716-446655440000.partial");fs::write(&tmp,b"partial").unwrap();
        let lock=root.join("_INGEST/state/writer.lock");fs::create_dir_all(lock.parent().unwrap()).unwrap();fs::write(&lock,b"dead owner").unwrap();filetime::set_file_mtime(&lock,filetime::FileTime::from_unix_time(0,0)).unwrap();
        append_journal(&root,serde_json::json!({"action":"transfer_started","temp_path":tmp})).unwrap();ingest_recover_stale_lease_sync(root.to_string_lossy().into_owned()).unwrap();
        assert!(!tmp.exists());assert!(!lock.exists());
    }
}

#[derive(Serialize,Deserialize,Clone,Default)]
pub struct SourcePlan { revision:String, sources:Vec<serde_json::Value> }
#[path="ingest_decisions.rs"]
pub mod decisions;
fn read_source_plan(root:&Path)->Result<SourcePlan,String>{
    let path=root.join("_INGEST/state/selection.json");
    match retry_network_io(||snapshot::read(&path)){Ok(data)=>serde_json::from_slice(&data).map_err(|e|e.to_string()),Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{retry_network_io(||fs::metadata(root)).map_err(|e|e.to_string())?;Ok(SourcePlan::default())},Err(e)=>Err(e.to_string())}
}
#[tauri::command]
pub async fn ingest_source_plan(project_root:String)->Result<SourcePlan,String>{
    crate::background::run(move||read_source_plan(Path::new(&project_root))).await?
}
#[tauri::command]
pub async fn ingest_stage_sources(project_root:String,revision:String,sources:Vec<serde_json::Value>)->Result<SourcePlan,String>{
    crate::background::run(move||{
        let root=Path::new(&project_root);let _lease=acquire_edit_lease(root)?;
        let current = read_source_plan(root)?;
        if root.join("_INGEST/state/collector.lock").exists() && !sources.starts_with(&current.sources) {
            return Err("Only new media can be added while copying.".into());
        }
        if current.revision!=revision{return Err("The media selection changed on another PC. Refresh and try again.".into());}
        let plan=SourcePlan{revision:Uuid::new_v4().to_string(),sources};
        decisions::write_plan(root,&plan)?;Ok(plan)
    }).await?
}
#[tauri::command]
pub async fn ingest_stop(project_root:String)->Result<(),String>{
    crate::background::run(move||{
        let root=Path::new(&project_root);
        if !retry_network_io(||root.join("_INGEST/state/collector.lock").try_exists()).map_err(|e|e.to_string())?{return Ok(());}
        retry_network_io(||fs::write(root.join("_INGEST/state/stop-request"),b"stop after current verified file")).map_err(|e|e.to_string())
    }).await?
}

#[tauri::command]
pub async fn ingest_eject_source(project_root:String,path:String)->Result<(),String>{
    crate::background::run(move||{
        let root=Path::new(&project_root);
        session::ensure_can_eject(root,&path)?;
        eject_removable_volume(&path)
    }).await?
}
#[cfg(windows)]
fn eject_removable_volume(path:&str)->Result<(),String>{
    use std::os::windows::{ffi::OsStrExt,io::{FromRawHandle,AsRawHandle}};
    let bytes=path.as_bytes();
    if bytes.len()!=3||!bytes[0].is_ascii_alphabetic()||bytes[1]!=b':'||!matches!(bytes[2],b'/'|b'\\'){return Err("Choose a removable drive root.".into());}
    let wide:Vec<u16>=std::ffi::OsStr::new(path).encode_wide().chain(Some(0)).collect();
    #[link(name="kernel32")] unsafe extern "system" {
        fn GetDriveTypeW(root:*const u16)->u32;
        fn CreateFileW(name:*const u16,access:u32,share:u32,security:*mut std::ffi::c_void,creation:u32,flags:u32,template:*mut std::ffi::c_void)->*mut std::ffi::c_void;
        fn DeviceIoControl(device:*mut std::ffi::c_void,code:u32,input:*mut std::ffi::c_void,input_size:u32,output:*mut std::ffi::c_void,output_size:u32,returned:*mut u32,overlapped:*mut std::ffi::c_void)->i32;
    }
    if unsafe{GetDriveTypeW(wide.as_ptr())}!=2{return Err("Only removable media can be ejected here.".into());}
    let device=format!(r"\\.\{}",&path[..2]);let device:Vec<u16>=std::ffi::OsStr::new(&device).encode_wide().chain(Some(0)).collect();
    let handle=unsafe{CreateFileW(device.as_ptr(),0xC0000000,3,std::ptr::null_mut(),3,0,std::ptr::null_mut())};
    if handle as isize == -1{return Err(format!("Could not open the drive for safe ejection: {}",std::io::Error::last_os_error()));}
    let file=unsafe{fs::File::from_raw_handle(handle)};
    // Windows refuses the lock if another app still has files open. Never
    // force removal or report success when the device rejects safe ejection.
    for code in [0x00090018,0x00090020,0x002D4808] {
        let mut returned=0;
        if unsafe{DeviceIoControl(file.as_raw_handle(),code,std::ptr::null_mut(),0,std::ptr::null_mut(),0,&mut returned,std::ptr::null_mut())}==0{
            return Err(format!("Could not safely eject the drive. Close any previews or apps using it and retry: {}",std::io::Error::last_os_error()));
        }
    }
    Ok(())
}
#[cfg(not(windows))]
fn eject_removable_volume(_path:&str)->Result<(),String>{Err("Eject this device using your operating system.".into())}

#[cfg(test)]
mod session_tests {
    use super::*;
    fn setup()->(tempfile::TempDir,PathBuf,PathBuf){
        let temp=tempfile::tempdir().unwrap();let root=temp.path().join("project");fs::create_dir(&root).unwrap();
        let source=temp.path().join("recording.wav");fs::write(&source,b"source recording").unwrap();(temp,root,source)
    }
    #[test]
    fn reopened_collector_has_local_identity_and_accepts_stop_without_unlocking(){
        let (_temp,root,_source)=setup();let lease=acquire_named_lease(&root,"collector.lock").unwrap();
        let status=ingest_lease_status_sync(root.to_string_lossy().into_owned());
        assert!(status.collecting&&status.own&&!status.stale);
        assert!(acquire_named_lease(&root,"collector.lock").is_err());
        tauri::async_runtime::block_on(ingest_stop(root.to_string_lossy().into_owned())).unwrap();
        assert!(ingest_lease_status_sync(root.to_string_lossy().into_owned()).stopping);
        assert!(lease.path.exists());drop(lease);
        assert!(!ingest_lease_status_sync(root.to_string_lossy().into_owned()).locked);
    }
    #[test]
    fn stopped_collection_keeps_queue_and_resume_verifies_without_duplicates(){
        let (_temp,root,source)=setup();let original=fs::read(&source).unwrap();
        let lease=acquire_named_lease(&root,"collector.lock").unwrap();
        fs::write(root.join("_INGEST/state/stop-request"),b"stop").unwrap();
        assert!(collect_with_lease(&root,vec![source.to_string_lossy().into_owned()],&lease).unwrap().files.is_empty());drop(lease);
        let next=collect_sync(root.to_string_lossy().into_owned(),vec![source.to_string_lossy().into_owned()]).unwrap();
        assert_eq!(next.files.len(),1);assert_eq!(fs::read(&source).unwrap(),original);
        assert_eq!(hash(Path::new(&next.files[0].inbox_path)).unwrap(),next.files[0].sha256);
        let again=collect_sync(root.to_string_lossy().into_owned(),vec![source.to_string_lossy().into_owned()]).unwrap();assert_eq!(again.files.len(),1);
    }
    #[test]
    fn grouping_and_filing_while_collecting_survive_the_next_commit(){
        let (_temp,root,source)=setup();let mut state=collect_sync(root.to_string_lossy().into_owned(),vec![source.to_string_lossy().into_owned()]).unwrap();
        fs::create_dir_all(root.join("Client/01_MEDIA/040_AUDIO_RAW")).unwrap();
        let collector=acquire_named_lease(&root,"collector.lock").unwrap();
        state.files[0].group_name=Some("Keep group".into());state.files[0].clients=vec!["Client".into()];state.files[0].client_paths=vec!["Client".into()];
        let mut added=state.files[0].clone();added.id=Uuid::new_v4().to_string();added.source="next.wav".into();added.clients.clear();added.client_paths.clear();added.group_name=None;
        ingest_save_sync(root.to_string_lossy().into_owned(),state).unwrap();
        let filed=file_selected_sync(root.to_string_lossy().into_owned(),None).unwrap();assert_eq!(filed.files[0].status,"Filed");
        let merged=commit_collected_file(&root,added,&collector).unwrap();assert_eq!(merged.files.len(),2);
        assert_eq!(merged.files[0].status,"Filed");assert_eq!(merged.files[0].group_name.as_deref(),Some("Keep group"));assert_eq!(merged.files[0].destinations.len(),1);
    }
    #[test]
    fn shared_selection_rejects_stale_writers_and_preserves_source_types(){
        let (_temp,root,source)=setup();
        let plan=tauri::async_runtime::block_on(ingest_stage_sources(root.to_string_lossy().into_owned(),"".into(),vec![serde_json::json!({"path":source,"role":"Clean audio"})])).unwrap();
        assert!(!plan.revision.is_empty());
        assert!(tauri::async_runtime::block_on(ingest_stage_sources(root.to_string_lossy().into_owned(),"".into(),Vec::new())).is_err());
        let state=collect_sync(root.to_string_lossy().into_owned(),vec![source.to_string_lossy().into_owned()]).unwrap();assert_eq!(state.files[0].role,"Clean audio");
        assert_eq!(read_source_plan(&root).unwrap().revision,plan.revision);
    }
    #[cfg(windows)]
    #[test]
    fn ejection_rejects_arbitrary_paths_and_local_drives(){
        assert!(eject_removable_volume("C:/folder").is_err());assert!(eject_removable_volume("C:/").is_err());
    }
}
