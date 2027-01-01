//! Native file-reference dragging. Only paths are offered; no media is copied.
use std::{
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};

static DRAGGING: AtomicBool = AtomicBool::new(false);
struct DragGuard;
impl Drop for DragGuard {
    fn drop(&mut self) {
        DRAGGING.store(false, Ordering::Release);
    }
}

fn validate_paths(client: &Path, paths: Vec<String>) -> Result<Vec<String>, String> {
    if paths.is_empty() || paths.len() > 2000 || !client.is_absolute() {
        return Err("Choose between 1 and 2,000 client files.".into());
    }
    let roots = crate::client_files::asset_roots(client)?;
    let mut result = Vec::new();
    let mut seen = std::collections::HashSet::new();
    for original in paths {
        if original.contains('\0') {
            return Err("Invalid file path.".into());
        }
        let path = Path::new(&original);
        let project = path
            .extension()
            .and_then(|s| s.to_str())
            .map(|s| {
                matches!(
                    s.to_ascii_lowercase().as_str(),
                    "prproj" | "aep" | "aepx" | "drp" | "sesx" | "blend"
                )
            })
            .unwrap_or(false);
        if !path.is_absolute() {
            return Err("Choose an absolute client asset path.".into());
        }
        let canonical = path
            .canonicalize()
            .map_err(|e| format!("{} is unavailable: {e}", path.display()))?;
        if !roots.iter().any(|root| canonical.starts_with(root)) {
            return Err("Choose an asset inside this client's configured media or Edit folders.".into());
        }
        if !canonical.is_dir() && (!canonical.is_file() || (!project && crate::media_browser::media_kind(path).is_none())) {
            return Err("Only media, folders and editing projects can be dragged.".into());
        }
        // Canonical paths are for validation only. Preserve mapped drives and
        // original UNC spelling in Premiere's reference.
        #[cfg(windows)]
        let original = crate::file_locations::shell_folder_path(Path::new(&original));
        if seen.insert(original.to_lowercase()) {
            result.push(original);
        }
    }
    Ok(result)
}

#[tauri::command]
pub async fn client_files_start_drag(
    app: tauri::AppHandle,
    client_path: String,
    paths: Vec<String>,
    category: Option<String>,
) -> Result<String, String> {
    DRAGGING
        .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
        .map_err(|_| "A file drag is already in progress.".to_string())?;
    let guard = DragGuard;
    // NAS metadata access can stall during disconnection. Keep it off the UI
    // thread and bound how long a gesture waits before reporting an error.
    let validation = tauri::async_runtime::spawn_blocking(move || {
        let paths = match category {
            Some(category) => crate::client_files::category_drag_paths(Path::new(&client_path), &category)?,
            None => paths,
        };
        validate_paths(Path::new(&client_path), paths)
    });
    let paths = tokio::time::timeout(std::time::Duration::from_secs(5), validation)
        .await
        .map_err(|_| "The media folder did not respond. Check the NAS connection.".to_string())?
        .map_err(|e| e.to_string())??;
    let (tx, rx) = tokio::sync::oneshot::channel();
    #[cfg(target_os = "macos")]
    let drag_app = app.clone();
    app.run_on_main_thread(move || {
        #[cfg(windows)]
        {
            let _guard = guard;
            let result = native::start(paths).map_err(|e| format!("Could not drag these files: {e}"));
            let _ = tx.send(result);
        }
        #[cfg(target_os = "macos")]
        {
            // AppKit drag sessions finish asynchronously. Keep the in-progress
            // guard until NSDraggingSource reports the drop or cancel.
            macos::start(&drag_app, paths, guard, tx);
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        {
            let _guard = guard;
            let _ = paths;
            let _ = tx.send(Err(
                "Native file dragging is currently available on Windows and macOS.".into(),
            ));
        }
    })
    .map_err(|e| e.to_string())?;
    rx.await.map_err(|e| e.to_string())?
}

// Existing NAS files are dragged as file URLs. NSFilePromiseProvider is the
// right API when the drop target must materialize a new file; Pepper only
// offers paths that already exist, matching the Windows CF_HDROP references.
#[cfg(target_os = "macos")]
mod macos {
    use super::*;
    use objc2::rc::Retained;
    use objc2::runtime::{AnyObject, NSObject, ProtocolObject};
    use objc2::{define_class, msg_send, AnyThread, DefinedClass, MainThreadMarker, MainThreadOnly};
    use objc2_app_kit::{
        NSApplication, NSDragOperation, NSDraggingContext, NSDraggingItem, NSDraggingSession,
        NSDraggingSource, NSEvent, NSEventModifierFlags, NSEventType, NSImage, NSPasteboardWriting,
        NSView, NSWorkspace,
    };
    use objc2_foundation::{NSArray, NSObjectProtocol, NSPoint, NSRect, NSSize, NSString, NSURL};
    use std::cell::RefCell;
    use std::sync::Mutex;
    use tauri::Manager;

    thread_local! {
        static ACTIVE_SOURCE: RefCell<Option<Retained<FileDragSource>>> = const { RefCell::new(None) };
    }

    struct DragIvars {
        done: Mutex<Option<tokio::sync::oneshot::Sender<Result<String, String>>>>,
        guard: Mutex<Option<DragGuard>>,
    }

    define_class!(
        #[unsafe(super = NSObject)]
        #[thread_kind = MainThreadOnly]
        #[ivars = DragIvars]
        struct FileDragSource;

        unsafe impl NSObjectProtocol for FileDragSource {}

        unsafe impl NSDraggingSource for FileDragSource {
            #[unsafe(method(draggingSession:sourceOperationMaskForDraggingContext:))]
            fn source_operation_mask(
                &self,
                _session: &NSDraggingSession,
                _context: NSDraggingContext,
            ) -> NSDragOperation {
                NSDragOperation::Copy
            }

            #[unsafe(method(draggingSession:endedAtPoint:operation:))]
            fn ended(
                &self,
                _session: &NSDraggingSession,
                _screen_point: NSPoint,
                operation: NSDragOperation,
            ) {
                let result = if operation == NSDragOperation::None {
                    "cancelled"
                } else {
                    "dropped"
                };
                if let Some(tx) = self.ivars().done.lock().ok().and_then(|mut done| done.take()) {
                    let _ = tx.send(Ok(result.into()));
                }
                let _ = self.ivars().guard.lock().ok().and_then(|mut guard| guard.take());
                ACTIVE_SOURCE.with(|slot| {
                    slot.borrow_mut().take();
                });
            }
        }
    );

    impl FileDragSource {
        fn new(
            mtm: MainThreadMarker,
            guard: DragGuard,
            done: tokio::sync::oneshot::Sender<Result<String, String>>,
        ) -> Retained<Self> {
            let this = Self::alloc(mtm).set_ivars(DragIvars {
                done: Mutex::new(Some(done)),
                guard: Mutex::new(Some(guard)),
            });
            unsafe { msg_send![super(this), init] }
        }

        fn finish(&self, result: Result<String, String>) {
            if let Some(tx) = self.ivars().done.lock().ok().and_then(|mut done| done.take()) {
                let _ = tx.send(result);
            }
            let _ = self.ivars().guard.lock().ok().and_then(|mut guard| guard.take());
        }
    }

    pub(super) fn start(
        app: &tauri::AppHandle,
        paths: Vec<String>,
        guard: DragGuard,
        done: tokio::sync::oneshot::Sender<Result<String, String>>,
    ) {
        let mtm = match MainThreadMarker::new() {
            Some(mtm) => mtm,
            None => {
                let _ = done.send(Err("Drag must start on the main thread".into()));
                return;
            }
        };
        let source = FileDragSource::new(mtm, guard, done);
        match begin_file_drag(app, &paths, &source) {
            Ok(()) => {
                ACTIVE_SOURCE.with(|slot| {
                    *slot.borrow_mut() = Some(source);
                });
            }
            Err(error) => source.finish(Err(format!("Could not drag these files: {error}"))),
        }
    }

    fn begin_file_drag(
        app: &tauri::AppHandle,
        paths: &[String],
        source: &FileDragSource,
    ) -> Result<(), String> {
        let window = app
            .get_webview_window("main")
            .ok_or("Pepper window unavailable")?;
        let ns_window = window.ns_window().map_err(|e| e.to_string())?;
        if ns_window.is_null() {
            return Err("Pepper window unavailable".into());
        }
        unsafe {
            let ns_window: &objc2_app_kit::NSWindow = &*ns_window.cast();
            let view: Retained<NSView> = ns_window
                .contentView()
                .ok_or("Pepper content view unavailable")?;
            let ns_app = NSApplication::sharedApplication(
                MainThreadMarker::new().ok_or("Drag must start on the main thread")?,
            );
            let event: Retained<NSEvent> = ns_app
                .currentEvent()
                .or_else(|| {
                    NSEvent::mouseEventWithType_location_modifierFlags_timestamp_windowNumber_context_eventNumber_clickCount_pressure(
                        NSEventType::LeftMouseDragged,
                        NSPoint::new(0.0, 0.0),
                        NSEventModifierFlags::empty(),
                        0.0,
                        ns_window.windowNumber(),
                        None,
                        0,
                        1,
                        1.0,
                    )
                })
                .ok_or("Could not start a file drag")?;
            let workspace = NSWorkspace::sharedWorkspace();
            let mut items = Vec::new();
            for path in paths {
                let ns_path = NSString::from_str(path);
                let url = NSURL::fileURLWithPath(&ns_path);
                let writer = ProtocolObject::<dyn NSPasteboardWriting>::from_retained(url);
                let item = NSDraggingItem::initWithPasteboardWriter(NSDraggingItem::alloc(), &writer);
                let icon: Retained<NSImage> = workspace.iconForFile(&ns_path);
                let frame = NSRect::new(NSPoint::new(0.0, 0.0), NSSize::new(32.0, 32.0));
                let contents: &AnyObject = &*(&*icon as *const NSImage as *const AnyObject);
                item.setDraggingFrame_contents(frame, Some(contents));
                items.push(item);
            }
            let array = NSArray::from_retained_slice(&items);
            let source_obj = ProtocolObject::<dyn NSDraggingSource>::from_ref(source);
            let _session = view.beginDraggingSessionWithItems_event_source(&array, &event, source_obj);
            Ok(())
        }
    }
}

#[cfg(windows)]
mod native {
    use std::{
        mem::{size_of, ManuallyDrop},
        ptr,
    };
    use windows::{
        core::*,
        Win32::{
            Foundation::*,
            System::{
                Com::*,
                Memory::*,
                Ole::*,
                SystemServices::{MK_LBUTTON, MODIFIERKEYS_FLAGS},
            },
            UI::{
                Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON},
                Shell::{SHCreateStdEnumFmtEtc, DROPFILES},
                WindowsAndMessaging::{GetCursorPos, GetWindowThreadProcessId, WindowFromPoint},
            },
        },
    };

    #[implement(IDataObject)]
    struct FileReferences {
        paths: Vec<u16>,
    }
    fn format() -> FORMATETC {
        FORMATETC {
            cfFormat: CF_HDROP.0,
            dwAspect: DVASPECT_CONTENT.0,
            lindex: -1,
            tymed: TYMED_HGLOBAL.0 as u32,
            ..Default::default()
        }
    }
    fn check(value: *const FORMATETC) -> HRESULT {
        let Some(value) = (unsafe { value.as_ref() }) else {
            return E_POINTER;
        };
        if value.cfFormat != CF_HDROP.0 {
            return DV_E_FORMATETC;
        }
        if value.dwAspect != DVASPECT_CONTENT.0 {
            return DV_E_DVASPECT;
        }
        if value.lindex != -1 {
            return DV_E_LINDEX;
        }
        if value.tymed & TYMED_HGLOBAL.0 as u32 == 0 {
            return DV_E_TYMED;
        }
        S_OK
    }
    pub(super) fn encode_paths(paths: &[String]) -> Vec<u16> {
        paths
            .iter()
            .flat_map(|path| path.encode_utf16().chain([0]))
            .chain([0])
            .collect()
    }
    #[allow(non_snake_case)]
    impl IDataObject_Impl for FileReferences_Impl {
        fn GetData(&self, requested: *const FORMATETC) -> Result<STGMEDIUM> {
            check(requested).ok()?;
            let bytes = size_of::<DROPFILES>() + self.paths.len() * size_of::<u16>();
            unsafe {
                let handle = GlobalAlloc(GMEM_MOVEABLE | GMEM_ZEROINIT, bytes)?;
                let address = GlobalLock(handle);
                if address.is_null() {
                    let _ = GlobalFree(Some(handle));
                    return Err(Error::from_win32());
                }
                ptr::write(
                    address.cast::<DROPFILES>(),
                    DROPFILES {
                        pFiles: size_of::<DROPFILES>() as u32,
                        fWide: true.into(),
                        ..Default::default()
                    },
                );
                ptr::copy_nonoverlapping(
                    self.paths.as_ptr(),
                    address
                        .cast::<u8>()
                        .add(size_of::<DROPFILES>())
                        .cast::<u16>(),
                    self.paths.len(),
                );
                let _ = GlobalUnlock(handle);
                // Ownership passes to the recipient, which calls ReleaseStgMedium.
                Ok(STGMEDIUM {
                    tymed: TYMED_HGLOBAL.0 as u32,
                    u: STGMEDIUM_0 { hGlobal: handle },
                    pUnkForRelease: ManuallyDrop::new(None),
                })
            }
        }
        fn QueryGetData(&self, value: *const FORMATETC) -> HRESULT {
            check(value)
        }
        fn EnumFormatEtc(&self, direction: u32) -> Result<IEnumFORMATETC> {
            if direction != DATADIR_GET.0 as u32 {
                return Err(E_NOTIMPL.into());
            }
            unsafe { SHCreateStdEnumFmtEtc(&[format()]) }
        }
        fn GetDataHere(&self, _: *const FORMATETC, _: *mut STGMEDIUM) -> Result<()> {
            Err(DV_E_FORMATETC.into())
        }
        fn GetCanonicalFormatEtc(&self, _: *const FORMATETC, output: *mut FORMATETC) -> HRESULT {
            if output.is_null() {
                return E_POINTER;
            }
            unsafe {
                (*output).ptd = ptr::null_mut();
            }
            E_NOTIMPL
        }
        fn SetData(&self, _: *const FORMATETC, _: *const STGMEDIUM, _: BOOL) -> Result<()> {
            Err(E_NOTIMPL.into())
        }
        fn DAdvise(&self, _: *const FORMATETC, _: u32, _: Ref<'_, IAdviseSink>) -> Result<u32> {
            Err(OLE_E_ADVISENOTSUPPORTED.into())
        }
        fn DUnadvise(&self, _: u32) -> Result<()> {
            Err(OLE_E_ADVISENOTSUPPORTED.into())
        }
        fn EnumDAdvise(&self) -> Result<IEnumSTATDATA> {
            Err(OLE_E_ADVISENOTSUPPORTED.into())
        }
    }

    #[implement(IDropSource)]
    struct FileDrag;
    #[allow(non_snake_case)]
    impl IDropSource_Impl for FileDrag_Impl {
        fn QueryContinueDrag(&self, escape: BOOL, keys: MODIFIERKEYS_FLAGS) -> HRESULT {
            if escape.as_bool() {
                return DRAGDROP_S_CANCEL;
            }
            if keys & MK_LBUTTON == MODIFIERKEYS_FLAGS(0) {
                // Dropping back onto Pepper must never re-ingest or reassign.
                let mut point = POINT::default();
                let mut pid = 0;
                unsafe {
                    if GetCursorPos(&mut point).is_err() {
                        return DRAGDROP_S_CANCEL;
                    }
                    GetWindowThreadProcessId(WindowFromPoint(point), Some(&mut pid));
                }
                return if pid == std::process::id() {
                    DRAGDROP_S_CANCEL
                } else {
                    DRAGDROP_S_DROP
                };
            }
            S_OK
        }
        fn GiveFeedback(&self, _: DROPEFFECT) -> HRESULT {
            DRAGDROP_S_USEDEFAULTCURSORS
        }
    }
    struct OleGuard;
    impl Drop for OleGuard {
        fn drop(&mut self) {
            unsafe {
                OleUninitialize();
            }
        }
    }
    pub(super) fn start(paths: Vec<String>) -> Result<String> {
        unsafe {
            // An IPC/SMB delay must not turn a released gesture into a new drop.
            if GetAsyncKeyState(VK_LBUTTON.0 as i32) >= 0 {
                return Ok("cancelled".into());
            }
            OleInitialize(None)?;
            let _ole = OleGuard;
            let data: IDataObject = FileReferences {
                paths: encode_paths(&paths),
            }
            .into();
            let source: IDropSource = FileDrag.into();
            let mut effect = DROPEFFECT_NONE;
            // This negotiates a non-destructive drag. No filesystem copy occurs
            // here; Premiere receives CF_HDROP and imports the existing paths.
            let result = DoDragDrop(&data, &source, DROPEFFECT_COPY, &mut effect);
            if result == DRAGDROP_S_CANCEL {
                return Ok("cancelled".into());
            }
            result.ok()?;
            Ok(if effect == DROPEFFECT_NONE {
                "cancelled"
            } else {
                "dropped"
            }
            .into())
        }
    }

    #[cfg(test)]
    mod tests {
        use super::*;
        #[test]
        fn data_object_advertises_and_round_trips_unicode_network_references() {
            let paths = vec![
                r"Z:\The Huddle\Client\音声.wav".into(),
                r"\\NASPLUS\Vault\Client\Camera A.mp4".into(),
                format!(r"Z:\{}\long.mp4", "folder\\".repeat(60)),
            ];
            let object: IDataObject = FileReferences {
                paths: encode_paths(&paths),
            }
            .into();
            unsafe {
                object.QueryGetData(&format()).ok().unwrap();
                let enumerator = object.EnumFormatEtc(DATADIR_GET.0 as u32).unwrap();
                let mut entries = [FORMATETC::default()];
                enumerator.Next(&mut entries, None).ok().unwrap();
                assert_eq!(entries[0].cfFormat, CF_HDROP.0);
                for _ in 0..2 {
                    let mut medium = object.GetData(&format()).unwrap();
                    let address = GlobalLock(medium.u.hGlobal);
                    let header = &*address.cast::<DROPFILES>();
                    assert!(header.fWide.as_bool());
                    let words = std::slice::from_raw_parts(
                        address
                            .cast::<u8>()
                            .add(header.pFiles as usize)
                            .cast::<u16>(),
                        encode_paths(&paths).len(),
                    );
                    assert_eq!(words, encode_paths(&paths));
                    let _ = GlobalUnlock(medium.u.hGlobal);
                    ReleaseStgMedium(&mut medium);
                }
                let mut unsupported = format();
                unsupported.cfFormat = 1;
                assert!(object.GetData(&unsupported).is_err());
                assert!(object.GetData(ptr::null()).is_err());
                assert_eq!(object.QueryGetData(&unsupported), DV_E_FORMATETC);
            }
        }
        #[test]
        fn a_released_gesture_cannot_start_a_drag() {
            if unsafe { GetAsyncKeyState(VK_LBUTTON.0 as i32) } >= 0 {
                assert_eq!(start(vec![r"Z:\missing.mp4".into()]).unwrap(), "cancelled");
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn category_drags_offer_folders_and_preserve_media_boundaries() {
        let temp = tempfile::tempdir().unwrap();
        let client = temp.path().join("client");
        for folder in ["010_VIDEO_PROXY", "020_VIDEO_RAW", "030_AUDIO_CLEAN", "040_AUDIO_RAW", "060_MUSIC", "Custom", ".hidden", "Adobe Premiere Pro Auto-Save"] {
            std::fs::create_dir_all(client.join("01_MEDIA").join(folder)).unwrap();
        }
        std::fs::write(client.join("01_MEDIA/loose.mp4"), b"source").unwrap();
        for (category, expected) in [("video", 2), ("audio", 3), ("all", 6)] {
            let paths = crate::client_files::category_drag_paths(&client, category).unwrap();
            assert_eq!(paths.len(), expected);
            assert!(paths.iter().all(|path| Path::new(path).is_dir()));
            assert_eq!(validate_paths(&client, paths).unwrap().len(), expected);
        }
        assert!(crate::client_files::category_drag_paths(&client, "edit").is_err());
        let outside = temp.path().join("outside");
        std::fs::create_dir(&outside).unwrap();
        assert!(validate_paths(&client, vec![outside.to_string_lossy().into_owned()]).is_err());
        std::fs::create_dir(client.join("Originals")).unwrap();
        std::fs::write(client.join(".pepper-client.json"), br#"{"folder_destinations":{"video_raw":"Originals"}}"#).unwrap();
        let video = crate::client_files::category_drag_paths(&client, "video").unwrap();
        assert!(video.contains(&client.join("Originals").to_string_lossy().into_owned()));
        assert_eq!(validate_paths(&client, video).unwrap().len(), 2);
        assert_eq!(std::fs::read(client.join("01_MEDIA/loose.mp4")).unwrap(), b"source");
    }
    #[test]
    fn miscellaneous_and_configured_media_and_edit_files_are_draggable() {
        let temp = tempfile::tempdir().unwrap();
        let client = temp.path().join("client");
        std::fs::create_dir_all(&client).unwrap();
        std::fs::write(client.join(".pepper-client.json"), br#"{"folder_destinations":{"edit":"Editing","media":"Footage","video_raw":"Originals","misc":"Supporting"}}"#).unwrap();
        for relative in ["01_MEDIA/080_MISCELLANEOUS/clip.mp4", "01_MEDIA/Custom/scene.blend", "Editing/main.prproj", "Footage/custom/mic.wav", "Originals/camera.mov", "Supporting/scene.blend"] {
            let path = client.join(relative);
            std::fs::create_dir_all(path.parent().unwrap()).unwrap();
            std::fs::write(&path, b"original").unwrap();
            let result = validate_paths(&client, vec![path.to_string_lossy().into_owned()]).unwrap();
            assert_eq!(result.len(), 1, "{relative}");
            assert_eq!(std::fs::read(path).unwrap(), b"original");
        }
    }
    #[test]
    fn validation_rejects_missing_outside_and_nonmedia_files() {
        let temp = tempfile::tempdir().unwrap();
        let client = temp.path().join("client");
        std::fs::create_dir_all(client.join("01_MEDIA/040_AUDIO_RAW")).unwrap();
        let file = client.join("01_MEDIA/040_AUDIO_RAW/REC.wav");
        std::fs::write(&file, b"fixture").unwrap();
        let path = file.to_string_lossy().to_string();
        assert_eq!(
            validate_paths(&client, vec![path.clone(), path.clone()])
                .unwrap()
                .len(),
            1
        );
        assert!(validate_paths(&client, vec![]).is_err());
        assert!(validate_paths(&client, vec!["relative.wav".into()]).is_err());
        assert!(validate_paths(
            &client,
            vec![client.join("missing.wav").to_string_lossy().into()]
        )
        .is_err());
        let outside = temp.path().join("outside.wav");
        std::fs::write(&outside, b"outside").unwrap();
        assert!(validate_paths(&client, vec![outside.to_string_lossy().into()]).is_err());
        let exe = file.with_extension("exe");
        std::fs::write(&exe, b"exe").unwrap();
        assert!(validate_paths(&client, vec![exe.to_string_lossy().into()]).is_err());
        assert_eq!(std::fs::read(file).unwrap(), b"fixture");
    }
}
