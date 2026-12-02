# 1.0.0-beta.3

- Window close-veto flow: `onWindowExit` is wired on both web chains; a veto notifies the
  runtime and the runtime drives the physical destroy itself (main-window id 0 remains a
  disclosed no-op) (#3 #19).
- Window operations: minimize/maximize/restore/recover serialize through a per-window queue;
  menu maximize routes through `WindowManager.maximizeWindow` (#2 #27); `wake_installed_app`
  fires on window status/focus queues (#1).
- `setColorMode` completion channel (#222): success and failure are both reported, one
  completion per take (FIFO). Rust side: `take_color_mode_completion() -> Option<bool>`;
  the pre-#222 failure slot is gone (failure text stays in the error log).
- reveal-in-dir (#223): keeps the implicit `ohos.want.action.viewData` Want
  (`parameters.fileUri` + `external_storage_uuid`, no bundle/ability/module triple, and no
  vendor pin — the adaptation contract forbids hard-coding the Huawei file manager). Known
  boundary: after the 2026-11-24 system update the system app selector may intercept
  multi-match viewData wants, so a picked non-file-manager handler reveals nothing. The
  no-fallback policy is unchanged and an unmatched system fails loudly; the error face
  documents 16000019 / 16000001 as unsupported and 16000011 as a calling-context error.
- Webview zoom: `zoomAccess(true)` is always set; programmatic and gesture zoom no longer
  follow the `zoom_hotkeys` switch (keyboard zoom is host-synthesized; Ctrl+= / Ctrl+-
  page zoom is ArkWeb-engine-native and outside the switch either way).
- Webview scale-change events now reach Rust: new `on_scale_change` builder and the
  `scale_change` gating option; the router's ack family gained the `scale-change` arm with
  the usual staleness guard.
- Element fullscreen: ArkWeb element fullscreen enter/exit is forwarded over the bridge
  (`onFullScreenEnter` / `onFullScreenExit`, opt-in via `eventOptions.fullScreenChange`);
  purely additive wire delta — mixed HAR/Rust versions degrade lazily.
- Display monitoring (#134): listeners are a process-level singleton that offs the previous
  handle generation before re-arming (duplicate layout events on stage re-entry are gone),
  and registration no longer sits behind the window gate.
- Budgets and guards: clipboard read gets a 60 s budget for the system authorization dialog
  (#20); print / create_pdf 60 s bridge budget (#41) with `activePrintTasks` race guards
  (#23); per-window blur fan-out and owner-checked window-key cleanup (#21).
- Cleanup: removed the dead global_shortcut event chain (+ its crossbeam dependency), the
  reserved `generate_window_id` export, the unused hilog binding dep under the `log`
  feature, and the dead `isZoomHotkeysEnabled` re-export.
- Package metadata: `BuildProfile.ets` `HAR_VERSION` now tracks the package version — the
  beta.2 tarball shipped the stale `1.0.0-beta.1` string.

# 1.0.0-beta.2

- New `allBridgePlugins` barrel export: one aggregated `LazyPlugin[]` covering every shipped
  bridge plugin, so scaffolded `EntryAbility`s pick up new plugins without template
  regeneration (`public bridgePlugins = allBridgePlugins`).
- New bridge plugins in the aggregate: `accessibility`, `continuation`, `screenshot`, and a
  `webview-cookie` module with incognito-profile selectors; `url` gains a sync facade for
  webview state.
- **Breaking**: `WindowKind.Float` is renamed `WindowKind.SubWindow` and `FloatPage.ets`
  becomes `SubWindowPage.ets` (#240) — behavior unchanged, exported names moved.
- Multi-UIAbility: process-wide single-runtime invariant — pending-registry handshake, spawned
  Ability fail-fast traces, per-instance menubar/rect seeding, and `onPrepareToTerminateAsync`
  gated to the primary instance only.
- Key handling: only `KeyType` Down/Up forward to Rust with precise NDK action mapping (#138);
  pre-IME key forwarding routes by `windowId` (#109); DOM key-repeat synthesis for webviews;
  `key_synthesis` 17100001 errors normalize and no longer kill the process.
- Sub-windows: maximize unlocked on API 19+, pre-maximize rect preserved on recover,
  `startMoving` guarded while maximized, decor-toggle inner-size readback healed with `Resized`
  events, creation/resize clamped to phone displays.
- Window events: rect/size callbacks throttled per window (16 ms leading+trailing) and stored
  per-window with `windowId` wrapping; `resize-by-drag` routed by windowId.
- Window actions: `set-cursor-icon`, `set-cursor-visible`, `set-decoration-flags`,
  `resize-inner`, all-displays enumeration, screen-global cursor feed.
- Webviews: create-failure rollback, ArkWeb engine version query, geometry consumed by the
  render layer (Stack wrapper + `AttributeUpdater`), intercept response headers use the
  top-level `Header` interface, cookie clear + incognito selectors, PDF scale, https-scheme
  protocol seeded at create time.
- Clipboard: `altText` written as a coexisting `text/plain` record (#214); `READ_PASTEBOARD`
  gated by form factor.
- Menu: `&` mnemonics stripped at every menubar/popup render point (#205); predefined
  fullscreen unified with the window-API dual path; ops rejected when no menu-callback window.
- Tray: icon-replace race fixed, native Folder icons render in the menubar, click handlers
  re-registered after async receiver swaps.
- Account: login response decode and interactive login timeout fixed.
- Ability lifecycle: `onAbilityDestroy` dispatched synchronously, `onWindowStageRestore`
  signature aligned with the base class, `hideAbility` guarded against the tray focus-restore
  race, `onCreate` fail-fast teardown, save-state flag + continuation session migration.
- `StageEventType` unknown values soft-fail instead of panicking.
- Global-shortcut: registration generations close the ghost-hotkey race; Released triggers are
  no longer synthesized (#212).
- Permissions: window permissions (`SET_WINDOW_TRANSPARENT`, `LOCK_WINDOW_CURSOR`) are declared
  by the consuming app's `module.json5` — the packaged HAR never carried them (tauri-cli
  scaffold templates declare them for you).

# 1.0.0-beta.1

- **Breaking**: remove `EagerPlugin`; every ArkTS plugin instance is now scoped to one
  module/session, and `PluginBase` rejects instance reuse. Module-owned resources stay in the
  corresponding registered Rust plugin instance.
- **Breaking**: plugin hooks receive `BridgePluginHookContext` with cancellation, and native
  `render(slot, renderOwner)` receives a per-appearance owner plus `disposeRender` cleanup.
- **Breaking**: generic bridge bindings move from component `render` to
  `init(bindings, bridgeOwner, context)` / `disposeBridge(bridgeOwner)`. The transport now follows
  the module's Ability session, so ability-only plugins do not depend on XComponent appearance.
- Propagate `renderOwner` through Rust XComponent surface/input/frame callbacks so stale native
  callbacks cannot mutate a replacement component's window, IME or geometry state.
- Serialize Ability/WindowStage/UI lifecycle with generation guards, bounded hook watchdogs and
  prepare-then-activate startup so Rust sinks exist before ability plugin installation.
- **Breaking**: enforce one `DefaultXComponent` per native module. One Ability supports multiple
  components/windows through distinct modules; the same module cannot belong to two active
  Ability sessions. Duplicate/empty `moduleName` entries fail configuration immediately, and the
  generated native `render` export also rejects a second concurrent root.
- **Breaking**: normalized node mounting — the named-slot model (`BridgeNodeSlot` /
  `BridgeNodeHost` / `slotId`) is gone. WebView `FrameNode`s mount into the module root tree
  (`context.appendChild`, host-owned unique key), full-bleed by default.
- **Breaking**: `CreateRequest`/`ControllerRequest`/`ScriptRequest`/`CreateResponse` drop
  `slotId`; `CreateRequest` gains optional `parentHandle` (`ohos.node` container handle) so an
  RS-layer node tree can adopt WebViews as children.
- **Breaking**: remove `windowKey`/`windowScope` and the `window_key` fields from `ohos.node` and
  WebView create contracts. Multiple WebViews use distinct IDs in
  the same module/component.
- **Breaking**: `BridgePluginContext.getWindow()` resolves the Window that owns the current
  module/component. `ohos.window` now requires `ui-context`, so sub-window queries no
  longer fall back to the Ability's main window.
- Route size/rect/avoid-area/keyboard callbacks from each component's actual Window to only its
  native module; only `windowStageEvent` remains Ability-wide.
- The module/component root exists before `ui-context-ready`; `onInstall` can mount.
- Add named `invokeNativeSyncProcessWide` for process-global plugin transitions; ArkWeb engine
  initialization uses it to coordinate all active plugin facades before the first WebView.
- **Breaking**: remove numeric plugin versions and module filters from the public plugin contract.
  Rust registries export `{ id, execution, requires }`; each Host automatically selects and
  validates the matching ArkTS factory.
- Business layering is page `Stack` declaration order; `underlay`/`foreground` hosts are gone.

--- 
# 1.0.0-beta.0

- Pluginized bridge: typed `BridgePlugin` contract (async / main-thread sync), `BridgeRuntime` / `BridgeMainThread` capabilities, named N-API values only (no JSON transport).
- Support worker-originated synchronous plugin calls through TSFN (`BridgeRuntime::call_sync_from_worker`).
- Add `EagerPlugin` / `LazyPlugin` factory model and attach the inbound event sink at ability create.
- Pluginize platform capabilities: app-control, files, permission, resource, url, webview, window.
- Fix WebView controller references released safely on dispose / last clone drop.

---

# 0.4.0-beta.7

- Fix onBackPressIntercept ran failed.

---

# 0.4.0-beta.6

- Support embedded webview

---

# 0.4.0-beta.5

- Add ResourceManager when init

---

# 0.4.0-beta.4

- Fix onBackPress trigger logic

---

# 0.4.0-beta.3

- Add avoidArea event
- Add onBackPress event

---

# 0.4.0-beta.2

- Support requestPermission method

---

# 0.4.0-beta.1

- Fix gesture for XComponent

---

# 0.4.0-beta.0

- Support non-full mode render.
- Add `oxc-ark` to format code.

---

# 0.3.0

- Allow render xcomponent and webview at the same time.
- Add sync method to load dynamic library.

---

# 0.2.2

- Fix: allow enable devtools

---

# 0.2.1

- Allow load page with html string.
- Allow load url with custom headers.

---

# 0.2.0

- Support webview render mode.

---

# 0.1.5-beta.0

- Add Webview render mode.

---

# 0.1.2

- Use XComponent's `on_frame` to replace `onFrame` callback.

---

# 0.1.1

- Revert: Use `native soloist` to replace `onFrame` callback.

---

# 0.1.0

- Use `native soloist` to replace `onFrame` callback.

---

# 0.0.2

- Allow use custom page or route
- Move default xcomponent to a single component

---

# 0.0.1

- init package
