//! UI Automation: the elements of a window, the focused element, and the element verbs
//! `pressElement`, `typeElement` and `focusElement`.
//!
//! - Elements are read through one cache request (name, control type, rectangle, password,
//!   off-screen, enabled), walking the control view of one window, never the desktop root. At
//!   most 150 are listed. A password field and everything under it is never listed and its value
//!   is never read; when it has focus it is reported with `isSecure` and an empty name.
//! - Roles use the macOS Accessibility names (`AXButton`, `AXTextField`, ...), because the
//!   desktop's safety rules and the planner already read those.
//! - Rectangles are physical pixels of the virtual screen in this Per-Monitor V2 process (design
//!   section 4, rule 5); the caller's map turns them into frame pixels.
//! - An element step answers `done` only when its pattern call succeeded and a later read shows
//!   the change: the toggle state, the selection, the expand state, the field's value, the focus,
//!   or for Invoke, any change in the window's names and values within 400 ms.
//!
//! UI Automation is COM: a [`Uia`] lives on the thread that made it, which must not be the UI
//! thread of the window it reads.

use serde_json::{Value, json};

/// The hello capabilities this module serves. dispatch.rs lists only what a module names here.
pub const CAPABILITIES: &[&str] = &[];

/// LIVE_AGENT_MAX_ELEMENTS.
pub const MAX_ELEMENTS: usize = 150;
/// LIVE_AGENT_MAX_ELEMENT_NAME, in UTF-16 units.
pub const MAX_NAME: usize = 200;
/// LIVE_AGENT_MAX_ROLE.
pub const MAX_ROLE: usize = 64;
/// Nodes one walk may visit, so a huge tree cannot stall an observation.
pub const MAX_NODES: usize = 4000;
/// How long an element step waits for its change to show.
pub const CHANGE_MS: u64 = 400;

/// A UI Automation control type id to the Accessibility role the desktop reads. Structural
/// types (panes, groups, windows, title bars, scroll bars, separators, thumbs) are `None` and
/// never listed, though the walk goes on below them.
pub fn ax_role(control_type: i32) -> Option<&'static str> {
    Some(match control_type {
        50000 => "AXButton",
        50002 => "AXCheckBox",
        50003 => "AXComboBox",
        50004 => "AXTextField",
        50005 => "AXLink",
        50006 => "AXImage",
        50007 | 50024 | 50029 => "AXRow",
        50008 => "AXList",
        50009 => "AXMenu",
        50010 => "AXMenuBar",
        50011 => "AXMenuItem",
        50012 => "AXProgressIndicator",
        50013 => "AXRadioButton",
        50015 => "AXSlider",
        50016 => "AXIncrementor",
        50018 => "AXTabGroup",
        50019 => "AXTab",
        50020 => "AXStaticText",
        50021 => "AXToolbar",
        50023 => "AXOutline",
        50028 | 50036 => "AXTable",
        50030 => "AXTextArea",
        50031 => "AXMenuButton",
        50035 => "AXCell",
        _ => return None,
    })
}

/// Text fields, as `FocusedElement.isTextField` means it.
pub fn is_text_role(role: &str) -> bool {
    matches!(role, "AXTextField" | "AXTextArea" | "AXComboBox")
}

/// General categories Cc, Cf, Zl and Zp: the characters the desktop refuses in a label. The same
/// table as `is_label_control` in protocol.rs, Unicode 15.1.
fn is_label_control(c: char) -> bool {
    c.is_control()
        || matches!(
            c as u32,
            0x00AD
                | 0x0600..=0x0605
                | 0x061C
                | 0x06DD
                | 0x070F
                | 0x0890..=0x0891
                | 0x08E2
                | 0x180E
                | 0x200B..=0x200F
                | 0x202A..=0x202E
                | 0x2060..=0x2064
                | 0x2066..=0x206F
                | 0xFEFF
                | 0xFFF9..=0xFFFB
                | 0x110BD
                | 0x110CD
                | 0x13430..=0x1343F
                | 0x1BCA0..=0x1BCA3
                | 0x1D173..=0x1D17A
                | 0xE0001
                | 0xE0020..=0xE007F
                | 0x2028
                | 0x2029
        )
}

/// An untrusted name as a label: control and format characters become spaces, runs of spaces
/// one, trimmed, and cut to `max` UTF-16 units without splitting a character.
pub fn clean_name(raw: &str, max: usize) -> String {
    let mut out = String::new();
    let mut units = 0;
    let mut space = false;
    for c in raw.chars() {
        let c = if is_label_control(c) || c.is_whitespace() {
            ' '
        } else {
            c
        };
        if c == ' ' {
            space = !out.is_empty();
            continue;
        }
        let need = c.len_utf16() + usize::from(space);
        if units + need > max {
            break;
        }
        if space {
            out.push(' ');
        }
        out.push(c);
        units += need;
        space = false;
    }
    out
}

/// One listed element, in physical pixels.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Element {
    pub n: u32,
    pub role: &'static str,
    pub name: String,
    pub left: i32,
    pub top: i32,
    pub width: i32,
    pub height: i32,
}

impl Element {
    /// The wire form (`ScreenElement`) through a map from physical pixels to frame pixels.
    pub fn json(&self, to_frame: &dyn Fn(i32, i32) -> (f64, f64)) -> Value {
        let (x0, y0) = to_frame(self.left, self.top);
        let (x1, y1) = to_frame(self.left + self.width, self.top + self.height);
        json!({
            "n": self.n,
            "role": self.role,
            "name": self.name,
            "x": x0.round() as i64,
            "y": y0.round() as i64,
            "w": (x1 - x0).round().max(0.0) as i64,
            "h": (y1 - y0).round().max(0.0) as i64,
        })
    }
}

/// The element with keyboard focus (`FocusedElement`).
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Focused {
    pub role: String,
    pub name: String,
    pub is_text_field: bool,
    pub is_secure: bool,
}

impl Focused {
    pub fn json(&self) -> Value {
        json!({
            "role": self.role,
            "name": self.name,
            "isTextField": self.is_text_field,
            "isSecure": self.is_secure,
        })
    }
}

/// An element step's result: an act outcome and its reason.
pub type Outcome = (&'static str, Option<&'static str>);

#[cfg(windows)]
pub use windows_uia::Uia;

#[cfg(windows)]
mod windows_uia {
    use super::*;
    use std::time::{Duration, Instant};
    use windows::Win32::Foundation::{HWND, RECT};
    use windows::Win32::System::Com::{
        CLSCTX_INPROC_SERVER, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx,
    };
    use windows::Win32::UI::Accessibility::{
        CUIAutomation8, ExpandCollapseState, ExpandCollapseState_Collapsed, IUIAutomation,
        IUIAutomationCacheRequest, IUIAutomationElement, IUIAutomationExpandCollapsePattern,
        IUIAutomationInvokePattern, IUIAutomationLegacyIAccessiblePattern,
        IUIAutomationSelectionItemPattern, IUIAutomationTogglePattern, IUIAutomationTreeWalker,
        IUIAutomationValuePattern, TreeScope_Element, UIA_BoundingRectanglePropertyId,
        UIA_ControlTypePropertyId, UIA_ExpandCollapsePatternId, UIA_InvokePatternId,
        UIA_IsEnabledPropertyId, UIA_IsOffscreenPropertyId, UIA_IsPasswordPropertyId,
        UIA_LegacyIAccessiblePatternId, UIA_NamePropertyId, UIA_SelectionItemPatternId,
        UIA_TogglePatternId, UIA_ValuePatternId,
    };
    use windows::core::BSTR;

    /// One UI Automation client on the thread that made it.
    pub struct Uia {
        automation: IUIAutomation,
        cache: IUIAutomationCacheRequest,
        walker: IUIAutomationTreeWalker,
    }

    /// What one listed element points at, kept for the element verbs of the same observation.
    pub struct Table {
        pub elements: Vec<Element>,
        nodes: Vec<IUIAutomationElement>,
        window: IUIAutomationElement,
    }

    impl Table {
        fn node(&self, n: u32) -> Option<&IUIAutomationElement> {
            let i = self.elements.iter().position(|e| e.n == n)?;
            self.nodes.get(i)
        }
    }

    impl Uia {
        /// Joins this thread to the multithreaded apartment and makes the client.
        pub fn new() -> windows::core::Result<Uia> {
            // SAFETY: COM setup on this thread; S_FALSE (already joined) is fine, and a thread
            // in another apartment still gets a working client from CoCreateInstance.
            unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                let automation: IUIAutomation =
                    CoCreateInstance(&CUIAutomation8, None, CLSCTX_INPROC_SERVER)?;
                let cache = automation.CreateCacheRequest()?;
                for property in [
                    UIA_NamePropertyId,
                    UIA_ControlTypePropertyId,
                    UIA_BoundingRectanglePropertyId,
                    UIA_IsPasswordPropertyId,
                    UIA_IsOffscreenPropertyId,
                    UIA_IsEnabledPropertyId,
                ] {
                    cache.AddProperty(property)?;
                }
                cache.SetTreeScope(TreeScope_Element)?;
                let walker = automation.ControlViewWalker()?;
                Ok(Uia {
                    automation,
                    cache,
                    walker,
                })
            }
        }

        /// The listed elements of one window, in walk order, numbered from 1.
        pub fn elements(&self, hwnd: HWND) -> windows::core::Result<Table> {
            // SAFETY: COM calls on this thread's client; every element is an owned reference.
            unsafe {
                let window = self
                    .automation
                    .ElementFromHandleBuildCache(hwnd, &self.cache)?;
                let mut table = Table {
                    elements: Vec::new(),
                    nodes: Vec::new(),
                    window: window.clone(),
                };
                let mut visited = 0;
                let mut stack: Vec<IUIAutomationElement> = Vec::new();
                if let Ok(first) = self
                    .walker
                    .GetFirstChildElementBuildCache(&window, &self.cache)
                {
                    stack.push(first);
                }
                while let Some(node) = stack.pop() {
                    visited += 1;
                    if visited > MAX_NODES || table.elements.len() >= MAX_ELEMENTS {
                        break;
                    }
                    if let Ok(next) = self
                        .walker
                        .GetNextSiblingElementBuildCache(&node, &self.cache)
                    {
                        stack.push(next);
                    }
                    // A password field and its subtree are never listed or read.
                    if node.CachedIsPassword().map(|b| b.as_bool()).unwrap_or(true) {
                        continue;
                    }
                    if let Ok(child) = self
                        .walker
                        .GetFirstChildElementBuildCache(&node, &self.cache)
                    {
                        stack.push(child);
                    }
                    let Some(role) = node.CachedControlType().ok().and_then(|t| ax_role(t.0))
                    else {
                        continue;
                    };
                    if node
                        .CachedIsOffscreen()
                        .map(|b| b.as_bool())
                        .unwrap_or(true)
                    {
                        continue;
                    }
                    let Ok(rect) = node.CachedBoundingRectangle() else {
                        continue;
                    };
                    let (width, height) = (rect.right - rect.left, rect.bottom - rect.top);
                    if width <= 0 || height <= 0 {
                        continue;
                    }
                    let name = node
                        .CachedName()
                        .map(|b| clean_name(&text_of(&b), MAX_NAME))
                        .unwrap_or_default();
                    if role == "AXStaticText" && name.is_empty() {
                        continue;
                    }
                    table.elements.push(Element {
                        n: table.elements.len() as u32 + 1,
                        role,
                        name,
                        left: rect.left,
                        top: rect.top,
                        width,
                        height,
                    });
                    table.nodes.push(node);
                }
                Ok(table)
            }
        }

        /// The element with keyboard focus now. A password field gives `isSecure` and no name.
        pub fn focused(&self) -> Option<Focused> {
            // SAFETY: COM calls on this thread's client.
            unsafe {
                let node = self
                    .automation
                    .GetFocusedElementBuildCache(&self.cache)
                    .ok()?;
                let secure = node.CachedIsPassword().map(|b| b.as_bool()).unwrap_or(true);
                let role = node
                    .CachedControlType()
                    .ok()
                    .and_then(|t| ax_role(t.0))
                    .unwrap_or("AXUnknown");
                let name = if secure {
                    String::new()
                } else {
                    node.CachedName()
                        .map(|b| clean_name(&text_of(&b), MAX_NAME))
                        .unwrap_or_default()
                };
                Some(Focused {
                    role: role.to_string(),
                    name,
                    is_text_field: is_text_role(role) || secure,
                    is_secure: secure,
                })
            }
        }

        /// The element is still there with the same role, and is not a password field now.
        fn live(&self, node: &IUIAutomationElement, element: &Element) -> Result<(), Outcome> {
            // SAFETY: live property reads of one element.
            unsafe {
                if node
                    .CurrentIsPassword()
                    .map(|b| b.as_bool())
                    .unwrap_or(true)
                {
                    return Err(("refused", Some("secure_field")));
                }
                let role = node.CurrentControlType().ok().and_then(|t| ax_role(t.0));
                if role != Some(element.role) {
                    return Err(("stale_target", None));
                }
                if !node
                    .CurrentIsEnabled()
                    .map(|b| b.as_bool())
                    .unwrap_or(false)
                {
                    return Err(("refused", Some("use_click")));
                }
            }
            Ok(())
        }

        /// Names and values of the window's listed elements, to see that an Invoke changed
        /// something. Values of password fields are never read: they are not listed.
        fn fingerprint(&self, table: &Table) -> Vec<String> {
            let mut out = Vec::new();
            // SAFETY: live property reads of listed elements and the window.
            unsafe {
                if let Ok(name) = table.window.CurrentName() {
                    out.push(text_of(&name));
                }
                for node in &table.nodes {
                    out.push(node.CurrentName().map(|b| text_of(&b)).unwrap_or_default());
                    if let Ok(value) =
                        node.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                    {
                        out.push(
                            value
                                .CurrentValue()
                                .map(|b| text_of(&b))
                                .unwrap_or_default(),
                        );
                    }
                }
            }
            out
        }

        fn wait_for(check: impl Fn() -> bool) -> bool {
            let deadline = Instant::now() + Duration::from_millis(CHANGE_MS);
            loop {
                if check() {
                    return true;
                }
                if Instant::now() >= deadline {
                    return false;
                }
                std::thread::sleep(Duration::from_millis(10));
            }
        }

        /// `pressElement`: Toggle, SelectionItem, ExpandCollapse, Invoke, then the default
        /// action, the first the element offers.
        pub fn press(&self, table: &Table, n: u32) -> Outcome {
            let Some(node) = table.node(n) else {
                return ("stale_target", None);
            };
            let element = &table.elements[(n - 1) as usize];
            if let Err(outcome) = self.live(node, element) {
                return outcome;
            }
            // SAFETY: pattern calls on one live element.
            unsafe {
                if let Ok(toggle) =
                    node.GetCurrentPatternAs::<IUIAutomationTogglePattern>(UIA_TogglePatternId)
                {
                    let Ok(before) = toggle.CurrentToggleState() else {
                        return ("refused", Some("event_failed"));
                    };
                    if toggle.Toggle().is_err() {
                        return ("refused", Some("event_failed"));
                    }
                    let changed = Self::wait_for(|| {
                        toggle
                            .CurrentToggleState()
                            .map(|s| s != before)
                            .unwrap_or(false)
                    });
                    return changed_or_unknown(changed);
                }
                if let Ok(item) = node.GetCurrentPatternAs::<IUIAutomationSelectionItemPattern>(
                    UIA_SelectionItemPatternId,
                ) {
                    if item
                        .CurrentIsSelected()
                        .map(|b| b.as_bool())
                        .unwrap_or(false)
                    {
                        return ("done", None);
                    }
                    if item.Select().is_err() {
                        return ("refused", Some("event_failed"));
                    }
                    let changed = Self::wait_for(|| {
                        item.CurrentIsSelected()
                            .map(|b| b.as_bool())
                            .unwrap_or(false)
                    });
                    return changed_or_unknown(changed);
                }
                if let Ok(expand) = node.GetCurrentPatternAs::<IUIAutomationExpandCollapsePattern>(
                    UIA_ExpandCollapsePatternId,
                ) && let Ok(before) = expand.CurrentExpandCollapseState()
                {
                    let call = if before == ExpandCollapseState_Collapsed {
                        expand.Expand()
                    } else {
                        expand.Collapse()
                    };
                    if call.is_err() {
                        return ("refused", Some("event_failed"));
                    }
                    let changed = Self::wait_for(|| {
                        expand
                            .CurrentExpandCollapseState()
                            .map(|s: ExpandCollapseState| s != before)
                            .unwrap_or(false)
                    });
                    return changed_or_unknown(changed);
                }
                let before = self.fingerprint(table);
                let called = if let Ok(invoke) =
                    node.GetCurrentPatternAs::<IUIAutomationInvokePattern>(UIA_InvokePatternId)
                {
                    invoke.Invoke().is_ok()
                } else if let Ok(legacy) = node
                    .GetCurrentPatternAs::<IUIAutomationLegacyIAccessiblePattern>(
                        UIA_LegacyIAccessiblePatternId,
                    )
                {
                    legacy.DoDefaultAction().is_ok()
                } else {
                    return ("refused", Some("use_click"));
                };
                if !called {
                    return ("refused", Some("event_failed"));
                }
                changed_or_unknown(Self::wait_for(|| self.fingerprint(table) != before))
            }
        }

        /// `typeElement`: inserts the text at the end of an editable field's value through the
        /// Value pattern and reads the value back. Never into a password field.
        pub fn type_into(&self, table: &Table, n: u32, text: &str) -> Outcome {
            let Some(node) = table.node(n) else {
                return ("stale_target", None);
            };
            let element = &table.elements[(n - 1) as usize];
            if let Err(outcome) = self.live(node, element) {
                return outcome;
            }
            if text.contains('\t') {
                return ("refused", Some("focus_key_in_text"));
            }
            // SAFETY: pattern calls on one live element that is not a password field.
            unsafe {
                let Ok(value) =
                    node.GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                else {
                    return ("refused", Some("use_click"));
                };
                if value
                    .CurrentIsReadOnly()
                    .map(|b| b.as_bool())
                    .unwrap_or(true)
                {
                    return ("refused", Some("use_click"));
                }
                let Ok(before) = value.CurrentValue() else {
                    return ("refused", Some("event_failed"));
                };
                let want = format!("{}{text}", text_of(&before));
                if value.SetValue(&BSTR::from(want.as_str())).is_err() {
                    return ("refused", Some("event_failed"));
                }
                let changed = Self::wait_for(|| {
                    value
                        .CurrentValue()
                        .map(|v| text_of(&v) == want)
                        .unwrap_or(false)
                });
                changed_or_unknown(changed)
            }
        }

        /// `focusElement`: gives the element keyboard focus and reads the focus back.
        pub fn focus(&self, table: &Table, n: u32) -> Outcome {
            let Some(node) = table.node(n) else {
                return ("stale_target", None);
            };
            let element = &table.elements[(n - 1) as usize];
            if let Err(outcome) = self.live(node, element) {
                return outcome;
            }
            // SAFETY: one focus call and focus reads.
            unsafe {
                if node.SetFocus().is_err() {
                    return ("refused", Some("event_failed"));
                }
                let changed = Self::wait_for(|| {
                    self.automation
                        .GetFocusedElement()
                        .and_then(|f| self.automation.CompareElements(&f, node))
                        .map(|same| same.as_bool())
                        .unwrap_or(false)
                });
                if changed {
                    ("done", None)
                } else {
                    ("unknown_effect", Some("focus_not_target"))
                }
            }
        }

        /// The length in UTF-16 units of the focused field's value, read through the Value
        /// pattern; `None` for a password field, a read-only one, or one without the pattern.
        pub fn focused_text_len(&self) -> Option<usize> {
            // SAFETY: live reads of the focused element; a password field's value is never read.
            unsafe {
                let node = self.automation.GetFocusedElement().ok()?;
                if node
                    .CurrentIsPassword()
                    .map(|b| b.as_bool())
                    .unwrap_or(true)
                {
                    return None;
                }
                let value = node
                    .GetCurrentPatternAs::<IUIAutomationValuePattern>(UIA_ValuePatternId)
                    .ok()?;
                Some(value.CurrentValue().ok()?.len())
            }
        }

        /// The physical rectangle UI Automation reports for a listed element now.
        pub fn rect(&self, table: &Table, n: u32) -> Option<RECT> {
            // SAFETY: one live property read.
            unsafe { table.node(n)?.CurrentBoundingRectangle().ok() }
        }
    }

    fn text_of(b: &BSTR) -> String {
        String::from_utf16_lossy(b)
    }

    fn changed_or_unknown(changed: bool) -> Outcome {
        if changed {
            ("done", None)
        } else {
            ("unknown_effect", Some("uncertain_effect"))
        }
    }
}

#[cfg(windows)]
pub use windows_uia::Table;

/// `Uia::focused_text_len` from a client of the calling thread, made on first use: the field
/// reader `input.rs` confirms typed runs with.
#[cfg(windows)]
pub fn focused_text_len() -> Option<usize> {
    thread_local! {
        static CLIENT: std::cell::RefCell<Option<Uia>> = const { std::cell::RefCell::new(None) };
    }
    CLIENT.with(|cell| {
        let mut client = cell.borrow_mut();
        if client.is_none() {
            *client = Uia::new().ok();
        }
        client.as_ref()?.focused_text_len()
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roles_use_the_accessibility_names() {
        assert_eq!(ax_role(50000), Some("AXButton"));
        assert_eq!(ax_role(50004), Some("AXTextField"));
        assert_eq!(ax_role(50002), Some("AXCheckBox"));
        assert_eq!(ax_role(50033), None, "a pane is structure");
        assert_eq!(ax_role(50032), None, "a window is structure");
        for id in 50000..50045 {
            if let Some(role) = ax_role(id) {
                assert!(role.len() <= MAX_ROLE && role.starts_with("AX"));
            }
        }
    }

    #[test]
    fn names_are_labels() {
        assert_eq!(clean_name("  Save\u{200B}\tnow\n ", 200), "Save now");
        assert_eq!(clean_name("\u{202E}abc", 200), "abc");
        let long = "x".repeat(300);
        assert_eq!(clean_name(&long, 200).encode_utf16().count(), 200);
        // A cut never splits a surrogate pair.
        let emoji = "\u{1F600}".repeat(150);
        let cut = clean_name(&emoji, 201);
        assert_eq!(cut.encode_utf16().count(), 200);
    }

    #[test]
    fn elements_read_as_the_desktop_reads_them() {
        let e = Element {
            n: 1,
            role: "AXButton",
            name: "Count".into(),
            left: 100,
            top: 50,
            width: 80,
            height: 24,
        };
        let half = |x: i32, y: i32| (f64::from(x) / 2.0, f64::from(y) / 2.0);
        assert_eq!(
            e.json(&half),
            json!({"n":1,"role":"AXButton","name":"Count","x":50,"y":25,"w":40,"h":12})
        );
        let f = Focused {
            role: "AXTextField".into(),
            name: String::new(),
            is_text_field: true,
            is_secure: true,
        };
        assert_eq!(f.json()["isSecure"], true);
    }
}
